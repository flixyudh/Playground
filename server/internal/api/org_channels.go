package api

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// orgChannelRow is the flat scan target: GORM's Scan maps columns by name
// and does not populate nested struct fields, so the join columns land flat
// and the handler maps them into the nested orgChannelView shape.
type orgChannelRow struct {
	ID                uuid.UUID  `json:"id"`
	AppID             uuid.UUID  `gorm:"type:uuid" json:"app_id"`
	AppSlug           string     `json:"app_slug"`
	AppName           string     `json:"app_name"`
	Name              string     `json:"name"`
	TargetReleaseID   *uuid.UUID `gorm:"type:uuid" json:"target_release_id"`
	TargetVersion     *string    `json:"target_version"`
	RolloutPercentage int        `json:"rollout_percentage"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

// orgChannelView is one row of the org-wide channels listing: the channel
// serialization the per-app listing returns, extended with the owning app's
// slug/name and the target release's version (joined, so the org table needs
// no per-app release fetches client-side).
type orgChannelView struct {
	ID                uuid.UUID  `json:"id"`
	AppID             uuid.UUID  `gorm:"type:uuid" json:"app_id"`
	App               orgAppRef  `json:"app"`
	Name              string     `json:"name"`
	TargetReleaseID   *uuid.UUID `gorm:"type:uuid" json:"target_release_id"`
	TargetVersion     *string    `json:"target_version"`
	RolloutPercentage int        `json:"rollout_percentage"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

type orgAppRef struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
}

// handleListOrgChannels godoc
//
//	@Summary		List every channel in the org with its owning app
//	@Description	Org-wide channels table: one row per channel across all of the org's apps, each carrying the owning app's slug/name and the target release's version. Read-only view — per-app channel management (rollout, retarget, history) stays on the app endpoints.
//	@Tags			channels
//	@Produce		json
//	@Success		200	{array}		orgChannelView
//	@Failure		404	{object}	map[string]string
//	@Router			/api/v1/orgs/{slug}/channels [get]
func (d Deps) handleListOrgChannels(c *gin.Context) {
	ctx := orgOf(c)
	rows := []orgChannelRow{}
	if err := d.db(c).
		Table("channels").
		Select("channels.id, channels.app_id, channels.name, channels.target_release_id, channels.rollout_percentage, channels.created_at, channels.updated_at, apps.slug AS app_slug, apps.name AS app_name, r.version AS target_version").
		Joins("JOIN apps ON apps.id = channels.app_id").
		Joins("LEFT JOIN releases r ON r.id = channels.target_release_id").
		Where("apps.org_id = ?", ctx.Org.ID).
		Order("channels.created_at ASC, channels.id ASC").
		Scan(&rows).Error; err != nil {
		failDB(c, err)
		return
	}
	out := make([]orgChannelView, 0, len(rows))
	for _, r := range rows {
		out = append(out, orgChannelView{
			ID: r.ID, AppID: r.AppID, App: orgAppRef{Slug: r.AppSlug, Name: r.AppName},
			Name: r.Name, TargetReleaseID: r.TargetReleaseID, TargetVersion: r.TargetVersion,
			RolloutPercentage: r.RolloutPercentage, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		})
	}
	c.JSON(http.StatusOK, out)
}
