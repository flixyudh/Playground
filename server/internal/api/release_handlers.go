package api

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"flota/server/internal/domain"
	"flota/server/internal/storage"
)

type createArtifactReq struct {
	Filename    string `json:"filename" binding:"required"`
	Kind        string `json:"kind" binding:"required,oneof=manifest container chunk asset"`
	ContentType string `json:"content_type"`
	SHA256      string `json:"sha256"`
	SizeBytes   int64  `json:"size_bytes"`
}

type createReleaseReq struct {
	Version   string              `json:"version" binding:"required"`
	Platform  string              `json:"platform" binding:"required,oneof=ios android"`
	Runtime   string              `json:"runtime" binding:"required,oneof=jsc hermes"`
	Channel   string              `json:"channel"`
	Artifacts []createArtifactReq `json:"artifacts" binding:"required,min=1"`
}

type artifactUpload struct {
	domain.ReleaseArtifact
	UploadURL string `json:"upload_url"` // presigned PUT, short-lived
}

type releaseCreated struct {
	domain.Release
	Artifacts []artifactUpload `json:"artifacts"`
}

// handleCreateRelease godoc
//
//	@Summary	Create a release draft and mint presigned PUTs for its artifacts
//	@Tags		releases
//	@Accept		json
//	@Produce	json
//	@Param		body	body		createReleaseReq	true	"Release draft"
//	@Success	201		{object}	releaseCreated
//	@Router		/api/v1/orgs/{slug}/apps/{app}/releases [post]
func (d Deps) handleCreateRelease(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	var req createReleaseReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	channel := req.Channel
	if channel == "" {
		channel = "production"
	}
	rel := domain.Release{
		AppID: app.ID, Version: req.Version,
		Platform: domain.Platform(req.Platform), Runtime: domain.Runtime(req.Runtime),
		Status: domain.ReleaseDraft, ReleaseChannel: channel,
		CreatedBy: &ctx.User.ID,
	}
	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&rel).Error; err != nil {
			return err
		}
		manifestKey := ""
		for _, a := range req.Artifacts {
			key := storage.BundleKey(ctx.Org.Slug, app.Slug, rel.Version, string(rel.Platform), string(rel.Runtime), a.Filename)
			art := domain.ReleaseArtifact{
				ReleaseID: rel.ID, S3Key: key, SHA256: a.SHA256,
				SizeBytes: a.SizeBytes, Kind: domain.ArtifactKind(a.Kind),
			}
			if a.Kind == "manifest" {
				manifestKey = key
			}
			if err := tx.Create(&art).Error; err != nil {
				return err
			}
		}
		if manifestKey == "" {
			return errNoManifest
		}
		return tx.Model(&rel).Update("mf_manifest_key", manifestKey).Error
	})
	if err != nil {
		if errors.Is(err, errNoManifest) {
			fail(c, http.StatusBadRequest, "artifacts must include exactly one manifest kind")
			return
		}
		if d.db(c).First(&domain.Release{}, "app_id = ? AND version = ? AND platform = ? AND runtime = ?",
			app.ID, req.Version, req.Platform, req.Runtime).Error == nil {
			fail(c, http.StatusConflict, "release version/platform/runtime already exists")
			return
		}
		failDB(c, err)
		return
	}

	uploads := make([]artifactUpload, 0, len(req.Artifacts))
	arts := []domain.ReleaseArtifact{}
	d.db(c).Where("release_id = ?", rel.ID).Find(&arts)
	for _, art := range arts {
		url, err := d.Store.PresignPut(c.Request.Context(), art.S3Key, "application/octet-stream")
		if err != nil {
			fail(c, http.StatusBadGateway, "could not presign upload: "+err.Error())
			return
		}
		uploads = append(uploads, artifactUpload{ReleaseArtifact: art, UploadURL: url})
	}
	c.JSON(http.StatusCreated, releaseCreated{Release: rel, Artifacts: uploads})
}

type apiError string

// Error implements the error interface so apiError sentinels compose with
// errors.Is.
func (e apiError) Error() string { return string(e) }

const errNoManifest = apiError("no manifest artifact")

// handleCompleteUpload godoc
//
//	@Summary	Verify every artifact landed in RustFS after the presigned PUTs
//	@Tags		releases
//	@Produce	json
//	@Success	200	{object}	domain.Release
//	@Failure	409	{object}	map[string]string
//	@Router		/api/v1/releases/{id}/complete-upload [post]
func (d Deps) handleCompleteUpload(c *gin.Context) {
	app := deviceApp(c)
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	if err := d.db(c).First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	arts := []domain.ReleaseArtifact{}
	d.db(c).Where("release_id = ?", rel.ID).Find(&arts)
	missing := []string{}
	for _, a := range arts {
		_, exists, err := d.Store.Head(c.Request.Context(), a.S3Key)
		if err != nil {
			fail(c, http.StatusBadGateway, "storage probe failed: "+err.Error())
			return
		}
		if !exists {
			missing = append(missing, a.S3Key)
		}
	}
	if len(missing) > 0 {
		c.JSON(http.StatusConflict, gin.H{"error": "artifacts missing from storage", "missing": missing})
		return
	}
	c.JSON(http.StatusOK, gin.H{"release": rel, "app": app.Slug, "complete": true})
}

// sumArtifactBytes totals a release's client-declared artifact sizes. The
// server does not verify these numbers against the stored objects — the
// budget is a guardrail over self-reported sizes.
func sumArtifactBytes(tx *gorm.DB, releaseID uuid.UUID) (int64, error) {
	var total int64
	err := tx.Model(&domain.ReleaseArtifact{}).
		Where("release_id = ?", releaseID).
		Select("COALESCE(SUM(size_bytes), 0)").
		Scan(&total).Error
	return total, err
}

// handlePublish godoc
//
//	@Summary	Publish a draft: artifacts become resolvable on the channel
//	@Tags		releases
//	@Produce	json
//	@Success	200	{object}	domain.Release
//	@Failure	409	{object}	map[string]string
//	@Router		/api/v1/releases/{id}/publish [post]
func (d Deps) handlePublish(c *gin.Context) {
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	if err := d.db(c).First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	if err := domain.CanPublish(&rel); err != nil {
		fail(c, http.StatusConflict, err.Error())
		return
	}
	app := domain.App{}
	if err := d.db(c).First(&app, "id = ?", rel.AppID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	now := timeNow()
	actor := actorOf(c)
	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		// Warn-only budget guard: the release's total artifact size is
		// compared against the app's budget; strictly exceeding it marks the
		// release with a warning but never fails the publish. previous_bytes
		// is the total of the release this publish supersedes on the channel,
		// when one is currently targeted.
		actual, err := sumArtifactBytes(tx, rel.ID)
		if err != nil {
			return err
		}
		ch := domain.Channel{}
		chExists := tx.First(&ch, "app_id = ? AND name = ?", rel.AppID, rel.ReleaseChannel).Error == nil
		var previous *int64
		if chExists && ch.TargetReleaseID != nil {
			prevBytes, err := sumArtifactBytes(tx, *ch.TargetReleaseID)
			if err != nil {
				return err
			}
			previous = &prevBytes
		}

		rel.Status = domain.ReleasePublished
		rel.PublishedAt = &now
		rel.BudgetWarning = domain.SizeBudgetWarning(app.SizeBudgetBytes, actual, previous)
		if err := tx.Model(&rel).Updates(map[string]any{
			"status": rel.Status, "published_at": now, "budget_warning": rel.BudgetWarning,
		}).Error; err != nil {
			return err
		}
		// Channel pointer moves to the new release; the previous target is
		// superseded but its objects stay in RustFS untouched.
		if !chExists {
			if err := tx.Create(&domain.Channel{AppID: rel.AppID, Name: rel.ReleaseChannel, TargetReleaseID: &rel.ID}).Error; err != nil {
				return err
			}
			// First publish on a channel that had to be created: record the
			// pointer set with no prior target.
			return recordChannelTargetEvent(tx, rel.AppID, ch.ID, rel.ID,
				domain.ChannelEventPublished, actor,
				map[string]any{"to_release_id": rel.ID, "to_version": rel.Version})
		}
		payload := map[string]any{"to_release_id": rel.ID, "to_version": rel.Version}
		if ch.TargetReleaseID != nil {
			payload["from_release_id"] = *ch.TargetReleaseID
			prev := domain.Release{}
			if err := tx.First(&prev, "id = ?", *ch.TargetReleaseID).Error; err == nil {
				payload["from_version"] = prev.Version
				domain.Supersede(&prev, now)
				if err := tx.Model(&prev).Updates(map[string]any{"status": prev.Status, "updated_at": now}).Error; err != nil {
					return err
				}
			}
		}
		ch.TargetReleaseID = &rel.ID
		if err := tx.Model(&ch).Update("target_release_id", &rel.ID).Error; err != nil {
			return err
		}
		return recordChannelTargetEvent(tx, rel.AppID, ch.ID, rel.ID,
			domain.ChannelEventPublished, actor, payload)
	})
	if err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, rel)
}

var errAlreadyInTarget = apiError("already promoted to this environment")

type promoteReq struct {
	To string `json:"to" binding:"required"`
}

// handlePromote godoc
//
//	@Summary		Promote a published release to a later environment
//	@Description	Creates a new release row in the target environment channel sharing the source artifact objects (no byte copies in storage), records promoted_from_release_id provenance, moves the target environment pointer, and supersedes its previous target. Fixed order staging → beta → production; backward and same-environment promotes are refused.
//	@Tags			releases
//	@Accept			json
//	@Produce		json
//	@Param			body	body		promoteReq	true	"Target environment"
//	@Success		201		{object}	domain.Release
//	@Failure		409		{object}	map[string]string
//	@Router			/api/v1/orgs/{slug}/apps/{app}/releases/{id}/promote [post]
func (d Deps) handlePromote(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	// Scoped to the path's app: a release id from another app is 404.
	if err := d.db(c).First(&rel, "id = ? AND app_id = ?", relID, app.ID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	var req promoteReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	target := domain.Channel{}
	if err := d.db(c).First(&target, "app_id = ? AND name = ?", app.ID, req.To).Error; err != nil {
		fail(c, http.StatusNotFound, "environment channel "+req.To+" does not exist")
		return
	}
	if err := domain.CanPromote(&rel, req.To, true); err != nil {
		fail(c, http.StatusConflict, err.Error())
		return
	}

	now := timeNow()
	actor := actorOf(c)
	// The promoted release is a new row in the target environment sharing the
	// source's artifact objects — the S3 keys are reused, no bytes move.
	promoted := rel
	promoted.Base = domain.Base{}
	promoted.ReleaseChannel = req.To
	promoted.Status = domain.ReleasePublished
	promoted.PublishedAt = &now
	promoted.RolledBackAt = nil
	promoted.PromotedFromReleaseID = &rel.ID

	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		// Backstop for a re-promote of the same version into the same
		// environment: the widened unique constraint would reject it; make
		// the conflict explicit instead.
		dup := domain.Release{}
		if err := tx.Where("app_id = ? AND version = ? AND platform = ? AND runtime = ? AND release_channel = ?",
			promoted.AppID, promoted.Version, promoted.Platform, promoted.Runtime, req.To).First(&dup).Error; err == nil {
			return fmt.Errorf("%w: release %s already exists in %s", errAlreadyInTarget, promoted.Version, req.To)
		}
		if err := tx.Create(&promoted).Error; err != nil {
			return err
		}
		arts := []domain.ReleaseArtifact{}
		if err := tx.Where("release_id = ?", rel.ID).Find(&arts).Error; err != nil {
			return err
		}
		for _, a := range arts {
			art := a
			art.Base = domain.Base{}
			art.ReleaseID = promoted.ID
			if err := tx.Create(&art).Error; err != nil {
				return err
			}
		}
		// Publish machinery: the target environment's previous pointer target
		// is superseded; the pointer moves to the promoted release.
		if target.TargetReleaseID != nil {
			prev := domain.Release{}
			if err := tx.First(&prev, "id = ?", *target.TargetReleaseID).Error; err == nil {
				domain.Supersede(&prev, now)
				if err := tx.Model(&prev).Updates(map[string]any{"status": prev.Status, "updated_at": now}).Error; err != nil {
					return err
				}
			}
		}
		target.TargetReleaseID = &promoted.ID
		if err := tx.Model(&target).Update("target_release_id", &promoted.ID).Error; err != nil {
			return err
		}
		return recordChannelTargetEvent(tx, app.ID, target.ID, promoted.ID,
			domain.ChannelEventPromoted, actor, map[string]any{
				"from_release_id": rel.ID, "from_version": rel.Version,
				"to_release_id": promoted.ID, "to_version": promoted.Version,
			})
	})
	if err != nil {
		if errors.Is(err, errAlreadyInTarget) {
			fail(c, http.StatusConflict, err.Error())
			return
		}
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, promoted)
}

// handleRollback godoc
//
//	@Summary		Roll a channel back to the previous published release
//	@Description	Metadata-only: re-points the channel pointer. Objects are never deleted.
//	@Tags			releases
//	@Produce		json
//	@Success		200	{object}	domain.Release
//	@Failure		409	{object}	map[string]string
//	@Router			/api/v1/releases/{id}/rollback [post]
func (d Deps) handleRollback(c *gin.Context) {
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	if err := d.db(c).First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	app := domain.App{}
	if err := d.db(c).First(&app, "id = ?", rel.AppID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	// Channels currently pointing at this release.
	channels := []domain.Channel{}
	d.db(c).Where("target_release_id = ?", rel.ID).Find(&channels)
	if len(channels) == 0 {
		fail(c, http.StatusConflict, "no channel currently targets this release")
		return
	}
	now := timeNow()
	actor := actorOf(c)
	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		candidates := []domain.Release{}
		// Superseded releases were published before this one and stay valid
		// rollback targets; objects are never deleted.
		if err := tx.Where("app_id = ? AND status IN ?", rel.AppID,
			[]domain.ReleaseStatus{domain.ReleasePublished, domain.ReleaseSuperseded}).
			Find(&candidates).Error; err != nil {
			return err
		}
		prior := domain.PriorRelease(&rel, candidates)
		if prior == nil {
			return errNoPrior
		}
		for _, ch := range channels {
			if err := tx.Model(&domain.Channel{}).Where("id = ?", ch.ID).
				Update("target_release_id", prior.ID).Error; err != nil {
				return err
			}
			// The channel now serves the rollback target; the event's
			// release_id is the new target, payload names what was undone.
			if err := recordChannelTargetEvent(tx, rel.AppID, ch.ID, prior.ID,
				domain.ChannelEventRolledBack, actor, map[string]any{
					"from_release_id": rel.ID, "from_version": rel.Version,
					"to_release_id": prior.ID, "to_version": prior.Version,
				}); err != nil {
				return err
			}
		}
		rel.Status = domain.ReleaseRolledBack
		rel.RolledBackAt = &now
		return tx.Model(&rel).Updates(map[string]any{"status": rel.Status, "rolled_back_at": now}).Error
	})
	if err != nil {
		if errors.Is(err, errNoPrior) {
			fail(c, http.StatusConflict, "no earlier published release to roll back to")
			return
		}
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, rel)
}

var errNoPrior = apiError("no prior release")

// handleDeleteRelease godoc
//
//	@Summary		Delete a draft release and its uploaded objects
//	@Description	Only drafts are deletable; published artifacts are immutable.
//	@Tags			releases
//	@Success		200	{object}	map[string]string
//	@Router			/api/v1/releases/{id} [delete]
func (d Deps) handleDeleteRelease(c *gin.Context) {
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	if err := d.db(c).First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	if rel.Status != domain.ReleaseDraft {
		fail(c, http.StatusConflict, "only draft releases can be deleted; roll back instead")
		return
	}
	arts := []domain.ReleaseArtifact{}
	d.db(c).Where("release_id = ?", rel.ID).Find(&arts)
	for _, a := range arts {
		if err := d.Store.Delete(c.Request.Context(), a.S3Key); err != nil {
			fail(c, http.StatusBadGateway, "could not delete object: "+err.Error())
			return
		}
	}
	if err := d.db(c).Delete(&rel).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

// handleGetRelease godoc
//
//	@Summary	Get a release with its artifacts
//	@Tags		releases
//	@Produce	json
//	@Success	200	{object}	map[string]any
//	@Router		/api/v1/releases/{id} [get]
func (d Deps) handleGetRelease(c *gin.Context) {
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	if err := d.db(c).First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	arts := []domain.ReleaseArtifact{}
	d.db(c).Where("release_id = ?", rel.ID).Find(&arts)
	c.JSON(http.StatusOK, gin.H{"release": rel, "artifacts": arts})
}

// handleListReleases godoc
//
//	@Summary	List the app's releases
//	@Tags		releases
//	@Produce	json
//	@Success	200	{array}	domain.Release
//	@Router		/api/v1/orgs/{slug}/apps/{app}/releases [get]
func (d Deps) handleListReleases(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	releases := []domain.Release{}
	d.db(c).Where("app_id = ?", app.ID).Order("created_at DESC").Find(&releases)
	c.JSON(http.StatusOK, releases)
}
