package api

import (
	"errors"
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
	err := d.DB.Transaction(func(tx *gorm.DB) error {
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
		if errorsIs(err, errNoManifest) {
			fail(c, http.StatusBadRequest, "artifacts must include exactly one manifest kind")
			return
		}
		if d.DB.First(&domain.Release{}, "app_id = ? AND version = ? AND platform = ? AND runtime = ?",
			app.ID, req.Version, req.Platform, req.Runtime).Error == nil {
			fail(c, http.StatusConflict, "release version/platform/runtime already exists")
			return
		}
		failDB(c, err)
		return
	}

	uploads := make([]artifactUpload, 0, len(req.Artifacts))
	arts := []domain.ReleaseArtifact{}
	d.DB.Where("release_id = ?", rel.ID).Find(&arts)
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

func (e apiError) Error() string { return string(e) }

const errNoManifest = apiError("no manifest artifact")

func errorsIs(err, target error) bool { return errors.Is(err, target) }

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
	if err := d.DB.First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	arts := []domain.ReleaseArtifact{}
	d.DB.Where("release_id = ?", rel.ID).Find(&arts)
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

// handlePublish godoc
//
//	@Summary	Publish a draft: artifacts become resolvable on the channel
//	@Tags		releases
//	@Produce	json
//	@Success	200	{object}	domain.Release
//	@Failure	409	{object}	map[string]string
//	@Router		/api/v1/releases/{id}/publish [post]
func (d Deps) handlePublish(c *gin.Context) {
	_ = deviceApp(c)
	relID, _ := uuid.Parse(c.Param("id"))
	rel := domain.Release{}
	if err := d.DB.First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	if err := domain.CanPublish(&rel); err != nil {
		fail(c, http.StatusConflict, err.Error())
		return
	}
	app := domain.App{}
	if err := d.DB.First(&app, "id = ?", rel.AppID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	now := timeNow()
	err := d.DB.Transaction(func(tx *gorm.DB) error {
		rel.Status = domain.ReleasePublished
		rel.PublishedAt = &now
		if err := tx.Model(&rel).Updates(map[string]any{
			"status": rel.Status, "published_at": now,
		}).Error; err != nil {
			return err
		}
		// Channel pointer moves to the new release; the previous target is
		// superseded but its objects stay in RustFS untouched.
		ch := domain.Channel{}
		if err := tx.First(&ch, "app_id = ? AND name = ?", rel.AppID, rel.ReleaseChannel).Error; err != nil {
			if err := tx.Create(&domain.Channel{AppID: rel.AppID, Name: rel.ReleaseChannel, TargetReleaseID: &rel.ID}).Error; err != nil {
				return err
			}
			return nil
		}
		if ch.TargetReleaseID != nil {
			prev := domain.Release{}
			if err := tx.First(&prev, "id = ?", *ch.TargetReleaseID).Error; err == nil {
				domain.Supersede(&prev, now)
				if err := tx.Model(&prev).Updates(map[string]any{"status": prev.Status, "updated_at": now}).Error; err != nil {
					return err
				}
			}
		}
		ch.TargetReleaseID = &rel.ID
		return tx.Model(&ch).Update("target_release_id", &rel.ID).Error
	})
	if err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, rel)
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
	if err := d.DB.First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	app := domain.App{}
	if err := d.DB.First(&app, "id = ?", rel.AppID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	// Channels currently pointing at this release.
	channels := []domain.Channel{}
	d.DB.Where("target_release_id = ?", rel.ID).Find(&channels)
	if len(channels) == 0 {
		fail(c, http.StatusConflict, "no channel currently targets this release")
		return
	}
	now := timeNow()
	err := d.DB.Transaction(func(tx *gorm.DB) error {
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
		}
		rel.Status = domain.ReleaseRolledBack
		rel.RolledBackAt = &now
		return tx.Model(&rel).Updates(map[string]any{"status": rel.Status, "rolled_back_at": now}).Error
	})
	if err != nil {
		if errorsIs(err, errNoPrior) {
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
	if err := d.DB.First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	if rel.Status != domain.ReleaseDraft {
		fail(c, http.StatusConflict, "only draft releases can be deleted; roll back instead")
		return
	}
	arts := []domain.ReleaseArtifact{}
	d.DB.Where("release_id = ?", rel.ID).Find(&arts)
	for _, a := range arts {
		if err := d.Store.Delete(c.Request.Context(), a.S3Key); err != nil {
			fail(c, http.StatusBadGateway, "could not delete object: "+err.Error())
			return
		}
	}
	if err := d.DB.Delete(&rel).Error; err != nil {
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
	if err := d.DB.First(&rel, "id = ?", relID).Error; err != nil {
		fail(c, http.StatusNotFound, "release not found")
		return
	}
	arts := []domain.ReleaseArtifact{}
	d.DB.Where("release_id = ?", rel.ID).Find(&arts)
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
	d.DB.Where("app_id = ?", app.ID).Order("created_at DESC").Find(&releases)
	c.JSON(http.StatusOK, releases)
}
