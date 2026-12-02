package api

import (
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"flota/server/internal/auth"
	"flota/server/internal/domain"
)

type createAppReq struct {
	Name           string `json:"name" binding:"required"`
	Slug           string `json:"slug"`
	Kind           string `json:"kind" binding:"required,oneof=host mini"`
	BundleID       string `json:"bundle_id"`
	MinHostVersion string `json:"min_host_version"`
}

// handleCreateApp godoc
//
//	@Summary	Register an app (host or mini) in the org
//	@Tags		apps
//	@Accept		json
//	@Produce	json
//	@Param		body	body		createAppReq	true	"App"
//	@Success	201		{object}	domain.App
//	@Router		/api/v1/orgs/{slug}/apps [post]
func (d Deps) handleCreateApp(c *gin.Context) {
	ctx := orgOf(c)
	var req createAppReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	slug := slugify(req.Slug)
	if slug == "" {
		slug = slugify(req.Name)
	}
	minHost := req.MinHostVersion
	if minHost == "" {
		minHost = "0.0.0"
	}
	app := domain.App{
		OrgID: ctx.Org.ID, Name: req.Name, Slug: slug,
		Kind: domain.AppKind(req.Kind), BundleID: req.BundleID, MinHostVersion: minHost,
	}
	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&app).Error; err != nil {
			return err
		}
		// Environment channels are part of the app model: every app is born
		// with staging/beta/production (migration 000002 backfills existing apps).
		for _, name := range domain.MissingEnvChannels(nil) {
			if err := tx.Create(&domain.Channel{AppID: app.ID, Name: name}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		if err := d.db(c).First(&domain.App{}, "org_id = ? AND slug = ?", ctx.Org.ID, slug).Error; err == nil {
			fail(c, http.StatusConflict, "app slug already exists in this org")
			return
		}
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, app)
}

// handleListApps godoc
//
//	@Summary	List apps in the org
//	@Tags		apps
//	@Produce	json
//	@Success	200	{array}	domain.App
//	@Router		/api/v1/orgs/{slug}/apps [get]
func (d Deps) handleListApps(c *gin.Context) {
	ctx := orgOf(c)
	apps := []domain.App{}
	d.db(c).Where("org_id = ?", ctx.Org.ID).Find(&apps)
	c.JSON(http.StatusOK, apps)
}

// handleGetApp godoc
//
//	@Summary	Get an app by slug
//	@Tags		apps
//	@Produce	json
//	@Success	200	{object}	domain.App
//	@Router		/api/v1/orgs/{slug}/apps/{app} [get]
func (d Deps) handleGetApp(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	c.JSON(http.StatusOK, app)
}

// optionalInt64 distinguishes an absent JSON field from an explicit null:
// absent leaves the stored value untouched, null clears it. A plain *int64
// cannot tell the two apart.
type optionalInt64 struct {
	Set   bool
	Value *int64
}

// UnmarshalJSON accepts either a JSON number or an explicit null; null sets
// Value to nil while keeping Set true.
func (o *optionalInt64) UnmarshalJSON(b []byte) error {
	o.Set = true
	if string(b) == "null" {
		return nil
	}
	var v int64
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	o.Value = &v
	return nil
}

// handleUpdateApp godoc
//
//	@Summary	Update app settings (admin)
//	@Tags		apps
//	@Accept		json
//	@Produce	json
//	@Success	200	{object}	domain.App
//	@Router		/api/v1/orgs/{slug}/apps/{app} [patch]
func (d Deps) handleUpdateApp(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	var req struct {
		Name           *string `json:"name"`
		BundleID       *string `json:"bundle_id"`
		MinHostVersion *string `json:"min_host_version"`
		// Value, not pointer: JSON null into a *optionalInt64 would nil the
		// pointer without calling UnmarshalJSON, losing the explicit-clear case.
		SizeBudgetBytes optionalInt64 `json:"size_budget_bytes"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	updates := map[string]any{}
	if req.Name != nil {
		updates["name"] = *req.Name
	}
	if req.BundleID != nil {
		updates["bundle_id"] = *req.BundleID
	}
	if req.MinHostVersion != nil {
		updates["min_host_version"] = *req.MinHostVersion
	}
	// Set-and-clearable: a number sets the budget, null removes it.
	if req.SizeBudgetBytes.Set {
		if req.SizeBudgetBytes.Value == nil {
			updates["size_budget_bytes"] = nil
		} else {
			if *req.SizeBudgetBytes.Value < 0 {
				fail(c, http.StatusBadRequest, "size_budget_bytes must be zero or greater")
				return
			}
			updates["size_budget_bytes"] = *req.SizeBudgetBytes.Value
		}
	}
	if len(updates) > 0 {
		if err := d.db(c).Model(app).Updates(updates).Error; err != nil {
			failDB(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, app)
}

// handleDeleteApp godoc
//
//	@Summary	Delete an app and its releases (admin)
//	@Tags		apps
//	@Success	200	{object}	map[string]string
//	@Router		/api/v1/orgs/{slug}/apps/{app} [delete]
func (d Deps) handleDeleteApp(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	if err := d.db(c).Delete(app).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

type deviceKeyCreated struct {
	Key   string `json:"key"` // shown exactly once
	AppID string `json:"app_id"`
}

// handleMintDeviceKey godoc
//
//	@Summary	Mint or rotate the app's device key (admin); plaintext shown once
//	@Tags		apps
//	@Success	201	{object}	deviceKeyCreated
//	@Router		/api/v1/orgs/{slug}/apps/{app}/device-key [post]
func (d Deps) handleMintDeviceKey(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	raw, err := auth.RandomToken(32)
	if err != nil {
		failDB(c, err)
		return
	}
	if err := d.db(c).Model(app).Update("device_key_hash", auth.HashToken(raw)).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, deviceKeyCreated{Key: raw, AppID: app.ID.String()})
}

type createChannelReq struct {
	Name string `json:"name" binding:"required"`
}

// handleCreateChannel godoc
//
//	@Summary	Create a release channel (admin)
//	@Tags		channels
//	@Accept		json
//	@Produce	json
//	@Success	201	{object}	domain.Channel
//	@Router		/api/v1/orgs/{slug}/apps/{app}/channels [post]
func (d Deps) handleCreateChannel(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	var req createChannelReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	// The three environment names are reserved; every app already has them.
	if domain.IsEnvironment(req.Name) {
		fail(c, http.StatusConflict, "channel name "+req.Name+" is reserved for environments")
		return
	}
	ch := domain.Channel{AppID: app.ID, Name: req.Name}
	if err := d.db(c).Create(&ch).Error; err != nil {
		if d.db(c).First(&domain.Channel{}, "app_id = ? AND name = ?", app.ID, req.Name).Error == nil {
			fail(c, http.StatusConflict, "channel already exists")
			return
		}
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, ch)
}

// handleListChannels godoc
//
//	@Summary	List the app's channels and their targets
//	@Tags		channels
//	@Produce	json
//	@Success	200	{array}	domain.Channel
//	@Router		/api/v1/orgs/{slug}/apps/{app}/channels [get]
func (d Deps) handleListChannels(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	channels := []domain.Channel{}
	d.db(c).Where("app_id = ?", app.ID).Find(&channels)
	c.JSON(http.StatusOK, channels)
}

type updateChannelReq struct {
	RolloutPercentage *int    `json:"rollout_percentage"`
	TargetReleaseID   *string `json:"target_release_id"`
}

// handleUpdateChannel godoc
//
//	@Summary		Update a channel's rollout percentage or move its target
//	@Description	Sets the share of devices that resolve the channel target (0-100) and/or re-points the channel's target release. Either or both fields may be sent. Below 100, out-of-cohort devices fall back to the channel's previous servable release instead of erroring. Raising the percentage only adds devices; v1 has no force flags or auto-halt. Every pointer move is recorded in the channel's history.
//	@Tags			channels
//	@Accept			json
//	@Produce		json
//	@Param			body	body		updateChannelReq	true	"Rollout percentage and/or target release id"
//	@Success		200		{object}	domain.Channel
//	@Failure		400		{object}	map[string]string
//	@Failure		404		{object}	map[string]string
//	@Router			/api/v1/orgs/{slug}/apps/{app}/channels/{channel} [patch]
func (d Deps) handleUpdateChannel(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	ch := domain.Channel{}
	if err := d.db(c).First(&ch, "app_id = ? AND name = ?", app.ID, c.Param("channel")).Error; err != nil {
		fail(c, http.StatusNotFound, "channel not found")
		return
	}
	var req updateChannelReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if req.RolloutPercentage == nil && req.TargetReleaseID == nil {
		fail(c, http.StatusBadRequest, "nothing to update: send rollout_percentage and/or target_release_id")
		return
	}
	if req.RolloutPercentage != nil {
		pct, err := domain.ClampRolloutPercentage(*req.RolloutPercentage)
		if err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		ch.RolloutPercentage = pct
	}

	// Retarget: validate the release before anything is written. Only
	// servable statuses (published, superseded) may hold a pointer — the
	// same set resolve serves from.
	retargeted := false
	targetVersion := ""
	var prevTarget *uuid.UUID
	if req.TargetReleaseID != nil {
		tid, err := uuid.Parse(*req.TargetReleaseID)
		if err != nil {
			fail(c, http.StatusBadRequest, "invalid target_release_id")
			return
		}
		target := domain.Release{}
		if err := d.db(c).First(&target, "id = ? AND app_id = ?", tid, app.ID).Error; err != nil {
			fail(c, http.StatusNotFound, "target release not found")
			return
		}
		if target.Status != domain.ReleasePublished && target.Status != domain.ReleaseSuperseded {
			fail(c, http.StatusConflict, "channel target must be a published or superseded release")
			return
		}
		targetVersion = target.Version
		retargeted = ch.TargetReleaseID == nil || *ch.TargetReleaseID != tid
		if retargeted {
			prevTarget = ch.TargetReleaseID
			ch.TargetReleaseID = &tid
		}
	}
	if req.RolloutPercentage != nil {
		if err := d.db(c).Model(&ch).Update("rollout_percentage", ch.RolloutPercentage).Error; err != nil {
			failDB(c, err)
			return
		}
	}
	if retargeted {
		newTarget := *ch.TargetReleaseID
		payload := map[string]any{"to_release_id": newTarget, "to_version": targetVersion}
		if prevTarget != nil {
			payload["from_release_id"] = *prevTarget
		}
		actor := actorOf(c)
		err := d.db(c).Transaction(func(tx *gorm.DB) error {
			if err := tx.Model(&domain.Channel{}).Where("id = ?", ch.ID).
				Update("target_release_id", newTarget).Error; err != nil {
				return err
			}
			return recordChannelTargetEvent(tx, app.ID, ch.ID, newTarget,
				domain.ChannelEventTargeted, actor, payload)
		})
		if err != nil {
			failDB(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, ch)
}
