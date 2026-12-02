package api

import (
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"golang.org/x/mod/semver"

	"flota/server/internal/analytics"
	"flota/server/internal/domain"
)

// ResolveResponse is the wire contract every device depends on — a valid
// MF-2 remote definition the SDK feeds straight into the federation runtime.
// The JSON shape is pinned by contract tests. Rollout is present only while
// a staged rollout is active on the channel (< 100%); at the 100% default
// the response is byte-identical to the pre-rollout contract.
type ResolveResponse struct {
	App       string           `json:"app"`
	Release   string           `json:"release"`
	Channel   string           `json:"channel"`
	Entry     string           `json:"entry"`
	Integrity ResolveIntegrity `json:"integrity"`
	Cache     ResolveCache     `json:"cache"`
	Rollout   *ResolveRollout  `json:"rollout,omitempty"`
}

// ResolveRollout surfaces the channel's staged-rollout state read-only: the
// percentage the server is enforcing and whether THIS device is in the
// cohort (it resolved the target, not the fallback). The server decides —
// SDKs never bucket client-side.
type ResolveRollout struct {
	Percentage int  `json:"percentage"`
	InCohort   bool `json:"in_cohort"`
}

// ResolveIntegrity carries the container checksum the SDK verifies after
// download.
type ResolveIntegrity struct {
	SHA256 string `json:"sha256"`
}

// ResolveCache tells the SDK how long it may serve the resolve response
// from cache.
type ResolveCache struct {
	MaxAgeSec int `json:"maxAgeSec"`
}

// handleResolve godoc
//
//	@Summary		Resolve the release a device should load
//	@Description	Per-app device key auth. 200 = MF-2 remote definition; 401 unknown key; 404 no published release on the channel (resolve_miss recorded); 409 incompatible platform/runtime/host version.
//	@Tags			device
//	@Produce		json
//	@Param			app			query		string	true	"App slug"
//	@Param			channel		query		string	false	"Channel (default production)"
//	@Param			platform	query		string	false	"ios|android"
//	@Param			runtime		query		string	false	"jsc|hermes"
//	@Param			hostVersion	query		string	false	"Host app version"
//	@Success		200			{object}	ResolveResponse
//	@Failure		401			{object}	map[string]string
//	@Failure		404			{object}	map[string]string
//	@Failure		409			{object}	map[string]string
//	@Router			/device/v1/resolve [get]
func (d Deps) handleResolve(c *gin.Context) {
	app := deviceApp(c)
	org := domain.Organization{}
	if err := d.db(c).First(&org, "id = ?", app.OrgID).Error; err != nil {
		fail(c, http.StatusNotFound, "app not found")
		return
	}

	// The path segment of the query must name this app; a device key is
	// scoped to exactly one app.
	if slug := c.Query("app"); slug != "" && slug != app.Slug {
		fail(c, http.StatusUnauthorized, "app key does not match requested app")
		return
	}
	req := domain.ResolveRequest{
		Channel:     orDefaultQuery(c, "channel", "production"),
		Platform:    domain.Platform(c.Query("platform")),
		Runtime:     domain.Runtime(c.Query("runtime")),
		HostVersion: c.Query("hostVersion"),
	}

	ch := domain.Channel{}
	if err := d.db(c).First(&ch, "app_id = ? AND name = ?", app.ID, req.Channel).Error; err != nil {
		d.recordResolveMiss(c, app, req)
		fail(c, http.StatusNotFound, "no published release on channel "+req.Channel)
		return
	}
	var target *domain.Release
	if ch.TargetReleaseID != nil {
		rel := domain.Release{}
		if err := d.db(c).First(&rel, "id = ?", *ch.TargetReleaseID).Error; err == nil {
			target = &rel
		}
	}
	// Staged-rollout fallback: the channel's previous servable release —
	// what out-of-cohort devices resolve instead of a 404. Nil when the
	// target is the only release (first rollout on the channel).
	var fallback *domain.Release
	if target != nil && ch.RolloutPercentage < 100 {
		candidates := []domain.Release{}
		d.db(c).Where("app_id = ? AND status IN ?", app.ID,
			[]domain.ReleaseStatus{domain.ReleasePublished, domain.ReleaseSuperseded}).Find(&candidates)
		fallback = domain.PriorRelease(target, candidates)
	}
	deviceID := deviceUUID(c.Query("deviceId"))
	hostTooOld := false
	if req.HostVersion != "" && app.MinHostVersion != "" {
		hostTooOld = semver.Compare(semverMount(req.HostVersion), semverMount(app.MinHostVersion)) < 0
	}
	decision := domain.DecideResolveRollout(target, fallback, ch.RolloutPercentage, deviceID, req, app.MinHostVersion, hostTooOld)
	if decision.NotFound {
		d.recordResolveMiss(c, app, req)
		fail(c, http.StatusNotFound, "no published release on channel "+req.Channel)
		return
	}
	if decision.Constraint != "" {
		c.JSON(http.StatusConflict, gin.H{"error": "incompatible release", "constraint": decision.Constraint})
		return
	}

	// Entry is a short-lived presigned GET of the stored (never rewritten)
	// mf-manifest.json; chunks ride the same origin via the bundle route.
	entry, err := d.Store.PresignGet(c.Request.Context(), decision.Release.MFManifestKey)
	if err != nil {
		fail(c, http.StatusBadGateway, "could not presign manifest: "+err.Error())
		return
	}
	sha := ""
	if art := d.manifestArtifact(c, decision.Release.ID); art != nil {
		sha = art.SHA256
	}

	d.touchDevice(c, app, req)
	resp := ResolveResponse{
		App:       app.Slug,
		Release:   decision.Release.Version,
		Channel:   req.Channel,
		Entry:     entry,
		Integrity: ResolveIntegrity{SHA256: sha},
		Cache:     ResolveCache{MaxAgeSec: d.Cfg.CacheMaxAgeSec},
	}
	// Rollout state is surfaced only while a staged rollout is active; at
	// the 100% default the response stays byte-identical to pre-rollout.
	if ch.RolloutPercentage < 100 {
		resp.Rollout = &ResolveRollout{
			Percentage: ch.RolloutPercentage,
			InCohort:   fallback == nil || decision.Release.ID == target.ID,
		}
	}
	c.JSON(http.StatusOK, resp)
}

func orDefaultQuery(c *gin.Context, key, def string) string {
	if v := c.Query(key); v != "" {
		return v
	}
	return def
}

// semverMount adapts bare versions ("5.4.0") to x/mod/semver's "v" prefix.
func semverMount(v string) string {
	if !strings.HasPrefix(v, "v") {
		return "v" + v
	}
	return v
}

func (d Deps) manifestArtifact(c *gin.Context, releaseID uuid.UUID) *domain.ReleaseArtifact {
	art := domain.ReleaseArtifact{}
	if err := d.db(c).First(&art, "release_id = ? AND kind = ?", releaseID, domain.ArtifactManifest).Error; err != nil {
		return nil
	}
	return &art
}

func (d Deps) recordResolveMiss(c *gin.Context, app *domain.App, req domain.ResolveRequest) {
	deviceID := deviceUUID(c.Query("deviceId"))
	analytics.RecordResolveMiss(d.db(c), app.OrgID, app.ID, deviceID, string(req.Platform), "")
}

// touchDevice upserts the anonymous device identity and last-seen stamp.
func (d Deps) touchDevice(c *gin.Context, app *domain.App, req domain.ResolveRequest) {
	raw := c.Query("deviceId")
	if raw == "" {
		return
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return // device ids are opaque; a malformed one is ignored, not stored
	}
	now := timeNow()
	dev := domain.Device{
		ID: id, OrgID: app.OrgID, AppID: app.ID,
		Platform: string(req.Platform),
	}
	d.db(c).Where(dev).Assign(domain.Device{LastSeenAt: now}).FirstOrCreate(&dev)
	d.db(c).Model(&dev).Update("last_seen_at", now)
}

func deviceUUID(raw string) *uuid.UUID {
	if raw == "" {
		return nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil
	}
	return &id
}

type ingestReq struct {
	Events []analytics.DeviceEvent `json:"events" binding:"required,min=1"`
}

type ingestResp struct {
	Accepted   int `json:"accepted"`
	Duplicates int `json:"duplicates"`
}

// handleIngestEvents godoc
//
//	@Summary	Batch-ingest device events (idempotent by client event UUID)
//	@Tags		device
//	@Accept		json
//	@Produce	json
//	@Param		body	body		ingestReq	true	"Event batch"
//	@Success	200		{object}	ingestResp
//	@Router		/device/v1/events [post]
func (d Deps) handleIngestEvents(c *gin.Context) {
	app := deviceApp(c)
	var req ingestReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	accepted, duplicates, err := analytics.Ingest(d.db(c), app.OrgID, app.ID, req.Events)
	if err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	c.JSON(http.StatusOK, ingestResp{Accepted: accepted, Duplicates: duplicates})
}

// handleFetchBundle godoc
//
//	@Summary		Stream bundle bytes for a key under this app's immutable prefix
//	@Description	Manifests rewrite artifact URLs to this route so chunks resolve relative to the manifest origin without exposing RustFS credentials.
//	@Tags			device
//	@Produce		octet-stream
//	@Success		200	{file}		binary
//	@Failure		404	{object}	map[string]string
//	@Router			/device/v1/bundles/{key} [get]
func (d Deps) handleFetchBundle(c *gin.Context) {
	app := deviceApp(c)
	org := domain.Organization{}
	if err := d.db(c).First(&org, "id = ?", app.OrgID).Error; err != nil {
		fail(c, http.StatusNotFound, "not found")
		return
	}
	key := strings.TrimPrefix(c.Param("key"), "/")
	// Tenant containment: a device key only fetches its own org/app tree.
	if !strings.HasPrefix(key, org.Slug+"/"+app.Slug+"/") {
		fail(c, http.StatusNotFound, "not found")
		return
	}
	body, contentType, err := d.Store.Get(c.Request.Context(), key)
	if err != nil {
		fail(c, http.StatusNotFound, "bundle not found")
		return
	}
	defer body.Close()
	c.Header("Content-Type", contentType)
	c.Header("Cache-Control", "private, max-age=60")
	c.Status(http.StatusOK)
	if _, err := io.Copy(c.Writer, body); err != nil {
		// Headers already sent; abort the stream rather than swallow it.
		c.AbortWithError(http.StatusInternalServerError, err) //nolint:errcheck
	}
}
