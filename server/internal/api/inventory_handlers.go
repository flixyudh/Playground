package api

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"flota/server/internal/domain"
)

const (
	deviceListDefaultLimit = 50
	deviceListMaxLimit     = 200
)

// deviceRow is one inventory row: the upserted device identity plus the
// release version its most recent attributed analytics event resolved to.
type deviceRow struct {
	domain.Device
	LastReleaseVersion *string `json:"last_release_version"`
}

type deviceListResponse struct {
	Devices []deviceRow `json:"devices"`
	Total   int64       `json:"total"`
	Limit   int         `json:"limit"`
	Offset  int         `json:"offset"`
}

// handleListDevices godoc
//
//	@Summary		List an app's devices (paginated)
//	@Description	Devices are upserted by resolve (touchDevice). Each row carries the release version of the device's most recent analytics event that was attributed to a release; unattributed events leave it empty.
//	@Tags			inventory
//	@Produce		json
//	@Param			limit	query		int	false	"Page size (1..200, default 50)"
//	@Param			offset	query		int	false	"Page offset (default 0)"
//	@Success		200		{object}	deviceListResponse
//	@Failure		400		{object}	map[string]string
//	@Router			/api/v1/orgs/{slug}/apps/{app}/devices [get]
func (d Deps) handleListDevices(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	limit := deviceListDefaultLimit
	if raw := c.Query("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > deviceListMaxLimit {
			fail(c, http.StatusBadRequest, "limit must be an integer between 1 and 200")
			return
		}
		limit = parsed
	}
	offset := 0
	if raw := c.Query("offset"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 {
			fail(c, http.StatusBadRequest, "offset must be a non-negative integer")
			return
		}
		offset = parsed
	}

	scoped := d.db(c).Model(&domain.Device{}).Where("org_id = ? AND app_id = ?", ctx.Org.ID, app.ID)
	var total int64
	if err := scoped.Count(&total).Error; err != nil {
		failDB(c, err)
		return
	}
	devices := []domain.Device{}
	if err := scoped.Order("last_seen_at DESC").Limit(limit).Offset(offset).Find(&devices).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, deviceListResponse{
		Devices: d.lastReleaseVersions(c, app.ID, devices),
		Total:   total, Limit: limit, Offset: offset,
	})
}

// lastReleaseVersions joins the analytics stream: for each listed device,
// the release of its most recent attributed event. Devices with none keep
// an empty version.
func (d Deps) lastReleaseVersions(c *gin.Context, appID uuid.UUID, devices []domain.Device) []deviceRow {
	rows := make([]deviceRow, len(devices))
	if len(devices) == 0 {
		return rows
	}
	ids := make([]uuid.UUID, len(devices))
	for i, dev := range devices {
		ids[i] = dev.ID
	}

	var pairs []struct {
		DeviceID  uuid.UUID
		ReleaseID uuid.UUID
	}
	if err := d.db(c).Raw(`SELECT DISTINCT ON (device_id) device_id, release_id FROM analytics_events
		WHERE app_id = ? AND device_id IN ? AND release_id IS NOT NULL
		ORDER BY device_id, occurred_at DESC`, appID, ids).Scan(&pairs).Error; err != nil {
		c.Error(err) //nolint:errcheck — surfaced to gin's error log; rows keep an empty version
	}

	versions := make(map[uuid.UUID]*string, len(pairs))
	for _, p := range pairs {
		rel := domain.Release{}
		if _, done := versions[p.DeviceID]; !done && d.db(c).First(&rel, "id = ?", p.ReleaseID).Error == nil {
			v := rel.Version
			versions[p.DeviceID] = &v
		}
	}
	for i, dev := range devices {
		rows[i] = deviceRow{Device: dev, LastReleaseVersion: versions[dev.ID]}
	}
	return rows
}

// sessionRow is one user session with a marker for the caller's own.
type sessionRow struct {
	domain.Session
	Current bool `json:"current"`
}

type sessionListResponse struct {
	Sessions []sessionRow `json:"sessions"`
}

// handleListSessions godoc
//
//	@Summary		List the caller's sessions
//	@Description	Includes every live and revoked session for the authenticated user; the current one is flagged.
//	@Tags			sessions
//	@Produce		json
//	@Success		200	{object}	sessionListResponse
//	@Router			/api/v1/me/sessions [get]
func (d Deps) handleListSessions(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	current := currentSession(c)
	sessions := []domain.Session{}
	if err := d.db(c).Where("user_id = ?", user.ID).Order("created_at DESC").Find(&sessions).Error; err != nil {
		failDB(c, err)
		return
	}
	rows := make([]sessionRow, len(sessions))
	for i, s := range sessions {
		rows[i] = sessionRow{Session: s, Current: current != nil && s.ID == current.ID}
	}
	c.JSON(http.StatusOK, sessionListResponse{Sessions: rows})
}

// handleRevokeSession godoc
//
//	@Summary		Revoke one of the caller's sessions
//	@Description	Metadata-only: the session row is stamped revoked; the next authenticated request on it fails. Sessions belonging to other users 404.
//	@Tags			sessions
//	@Param			id	path		string	true	"Session id"
//	@Success		200	{object}	domain.Session
//	@Failure		404	{object}	map[string]string
//	@Router			/api/v1/me/sessions/{id} [delete]
func (d Deps) handleRevokeSession(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	sessionID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		fail(c, http.StatusNotFound, "session not found")
		return
	}
	session := domain.Session{}
	if err := d.db(c).First(&session, "id = ? AND user_id = ?", sessionID, user.ID).Error; err != nil {
		fail(c, http.StatusNotFound, "session not found")
		return
	}
	now := timeNow()
	if err := d.db(c).Model(&session).Update("revoked_at", &now).Error; err != nil {
		failDB(c, err)
		return
	}
	session.RevokedAt = &now
	c.JSON(http.StatusOK, session)
}

// currentSession returns the caller's own session row when authentication
// was cookie-based; Bearer API-token callers have none.
func currentSession(c *gin.Context) *domain.Session {
	if raw, ok := c.Get(ctxSession); ok {
		if s, ok := raw.(*domain.Session); ok && s != nil {
			return s
		}
	}
	return nil
}
