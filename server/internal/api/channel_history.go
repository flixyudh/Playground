package api

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/datatypes"
	"gorm.io/gorm"

	"flota/server/internal/domain"
)

// recordChannelTargetEvent appends one history row inside the caller's
// transaction, so the event lands if and only if the pointer move does.
// The payload carries the from/to context of the move; release_version is
// joined at read time, not stored.
func recordChannelTargetEvent(tx *gorm.DB, appID, channelID, releaseID uuid.UUID,
	eventType domain.ChannelTargetEventType, actorID *uuid.UUID, payload map[string]any,
) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return tx.Create(&domain.ChannelTargetEvent{
		AppID:     appID,
		ChannelID: channelID,
		ReleaseID: releaseID,
		EventType: eventType,
		ActorID:   actorID,
		Payload:   datatypes.JSON(raw),
	}).Error
}

// actorOf returns the authenticated user's id for the event's actor_id, or
// nil when no user is on the context (defensive: every caller is user-gated).
func actorOf(c *gin.Context) *uuid.UUID {
	user, ok := c.Get(ctxUser)
	if !ok {
		return nil
	}
	u, ok := user.(*domain.User)
	if !ok {
		return nil
	}
	return &u.ID
}

// channelEventView is one row of the history endpoint: the event with the
// release version and actor identity joined in, newest first.
type channelEventView struct {
	ID             uuid.UUID                     `json:"id"`
	EventType      domain.ChannelTargetEventType `json:"event_type"`
	ReleaseID      uuid.UUID                     `json:"release_id"`
	ReleaseVersion string                        `json:"release_version"`
	ActorID        *uuid.UUID                    `gorm:"type:uuid" json:"actor_id"`
	ActorName      string                        `json:"actor_name"`
	ActorEmail     string                        `json:"actor_email"`
	Payload        datatypes.JSON                `json:"payload"`
	CreatedAt      time.Time                     `json:"created_at"`
}

// handleChannelHistory godoc
//
//	@Summary		Get a channel's target history
//	@Description	Every recorded pointer event for the channel (targeted, promoted, published, rolled_back), newest first, with the served release version and actor identity joined in. Channels that predate recording return an empty list, not an error.
//	@Tags			channels
//	@Produce		json
//	@Success		200	{array}		channelEventView
//	@Failure		404	{object}	map[string]string
//	@Router			/api/v1/orgs/{slug}/apps/{app}/channels/{channel}/history [get]
func (d Deps) handleChannelHistory(c *gin.Context) {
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
	events := []channelEventView{}
	err := d.db(c).Raw(`
		SELECT e.id, e.event_type, e.release_id,
		       COALESCE(r.version, '') AS release_version,
		       e.actor_id, COALESCE(u.name, '') AS actor_name,
		       COALESCE(u.email, '') AS actor_email,
		       e.payload, e.created_at
		FROM channel_target_events e
		LEFT JOIN releases r ON r.id = e.release_id
		LEFT JOIN users u ON u.id = e.actor_id
		WHERE e.channel_id = ?
		ORDER BY e.created_at DESC, e.id DESC
	`, ch.ID).Scan(&events).Error
	if err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, events)
}
