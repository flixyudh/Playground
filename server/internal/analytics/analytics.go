// Package analytics ingests device events (idempotent by client event UUID)
// and answers aggregation queries for the dashboard.
package analytics

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"gorm.io/datatypes"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"flota/server/internal/domain"
)

// DeviceEvent is one event from a device batch. ID is the client-minted
// UUID that makes ingest idempotent.
type DeviceEvent struct {
	ID         uuid.UUID      `json:"id"`
	Type       string         `json:"type"`
	DeviceID   *uuid.UUID     `json:"device_id"`
	ReleaseID  *uuid.UUID     `json:"release_id"`
	Platform   string         `json:"platform"`
	AppVersion string         `json:"app_version"`
	OccurredAt *time.Time     `json:"occurred_at"`
	Payload    datatypes.JSON `json:"payload"`
}

// ValidEvent reports whether t is a known event type.
func ValidEvent(t string) bool {
	switch t {
	case domain.EventOpen, domain.EventDownload, domain.EventInstall, domain.EventRollback, domain.EventResolveMiss:
		return true
	}
	return false
}

// Ingest inserts a batch, skipping events whose client UUID was already
// recorded (retries and offline replays are normal device behavior).
func Ingest(db *gorm.DB, orgID, appID uuid.UUID, events []DeviceEvent) (accepted, duplicates int, err error) {
	now := time.Now().UTC()
	for _, e := range events {
		if !ValidEvent(e.Type) {
			return accepted, duplicates, fmt.Errorf("unknown event type %q", e.Type)
		}
		occurred := now
		if e.OccurredAt != nil {
			occurred = *e.OccurredAt
		}
		row := domain.AnalyticsEvent{
			OrgID:         orgID,
			AppID:         appID,
			ReleaseID:     e.ReleaseID,
			ClientEventID: e.ID,
			DeviceID:      e.DeviceID,
			Event:         e.Type,
			Platform:      e.Platform,
			AppVersion:    e.AppVersion,
			OccurredAt:    occurred,
			Payload:       orEmptyJSON(e.Payload),
		}
		res := db.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "client_event_id"}},
			DoNothing: true,
		}).Create(&row)
		if res.Error != nil {
			return accepted, duplicates, fmt.Errorf("insert event %s: %w", e.ID, res.Error)
		}
		if res.RowsAffected == 0 {
			duplicates++
		} else {
			accepted++
		}
	}
	return accepted, duplicates, nil
}

// orEmptyJSON substitutes an empty JSON object: the column is NOT NULL and
// an absent payload is still data.
func orEmptyJSON(p datatypes.JSON) datatypes.JSON {
	if len(p) == 0 {
		return datatypes.JSON([]byte(`{}`))
	}
	return p
}

// RecordResolveMiss files the first-class resolve_miss metric. An empty
// channel is data, not an error log.
func RecordResolveMiss(db *gorm.DB, orgID, appID uuid.UUID, deviceID *uuid.UUID, platform, appVersion string) {
	e := domain.AnalyticsEvent{
		OrgID:         orgID,
		AppID:         appID,
		ClientEventID: uuid.Must(uuid.NewV7()),
		DeviceID:      deviceID,
		Event:         domain.EventResolveMiss,
		Platform:      platform,
		AppVersion:    appVersion,
		OccurredAt:    time.Now().UTC(),
		Payload:       datatypes.JSON([]byte(`{}`)),
	}
	if err := db.Create(&e).Error; err != nil {
		// Ingest is fire-and-forget for the device; a failed metric row must
		// not fail the resolve response, but it is never silently dropped.
		fmt.Printf("[analytics] record resolve_miss: %v\n", err)
	}
}

// AggRow is one aggregated bucket.
type AggRow struct {
	Bucket string `json:"bucket"`
	Group  string `json:"group"`
	Count  int64  `json:"count"`
}

// ValidGroupBy / valid metrics for the query endpoint.
func ValidGroupBy(by string) bool {
	switch by {
	case "release", "platform", "version":
		return true
	}
	return false
}

// ValidBucket reports whether b is a supported aggregation time bucket.
func ValidBucket(b string) bool {
	switch b {
	case "hour", "day":
		return true
	}
	return false
}

// Aggregate groups one metric over a time range. groupBy buckets by hour or
// day (date_trunc); by splits rows per release, platform, or app version.
// channel optionally scopes the rows to events attributed to releases on
// that channel — events without a release (or on other channels) are
// excluded, so an environment's numbers never include another environment's.
func Aggregate(db *gorm.DB, appID uuid.UUID, metric, bucket, by, channel string, from, to time.Time) ([]AggRow, error) {
	var groupExpr string
	switch by {
	case "release":
		groupExpr = "COALESCE(release_id::text, 'none')"
	case "platform":
		groupExpr = "NULLIF(platform, '')"
	case "version":
		groupExpr = "NULLIF(app_version, '')"
	default:
		return nil, fmt.Errorf("unsupported group-by %q", by)
	}
	if !ValidBucket(bucket) {
		return nil, fmt.Errorf("unsupported bucket %q", bucket)
	}
	rows := []AggRow{}
	format := "YYYY-MM-DD"
	if bucket == "hour" {
		format = `YYYY-MM-DD"T"HH24:MI`
	}
	query := db.Model(&domain.AnalyticsEvent{}).
		Select(fmt.Sprintf(
			`to_char(date_trunc('%s', occurred_at), '%s') AS bucket, COALESCE(%s, 'none') AS "group", COUNT(*) AS count`,
			bucket, format, groupExpr)).
		Where("app_id = ? AND event = ? AND occurred_at BETWEEN ? AND ?", appID, metric, from, to)
	if channel != "" {
		query = query.Where("release_id IN (SELECT id FROM releases WHERE app_id = ? AND release_channel = ?)", appID, channel)
	}
	err := query.
		Group("bucket, \"group\"").
		Order("bucket, \"group\"").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("aggregate %s: %w", metric, err)
	}
	return rows, nil
}
