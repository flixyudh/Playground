// Package domain holds the FLOTA data model and tenant-scoped business rules.
package domain

import (
	"time"

	"github.com/google/uuid"
	"github.com/lib/pq"
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

// Common model fields: UUIDv7 PK minted application-side.
type Base struct {
	ID        uuid.UUID `gorm:"type:uuid;primaryKey" json:"id"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type User struct {
	Base
	Email           string     `gorm:"uniqueIndex;size:320" json:"email"`
	Name            string     `json:"name"`
	PasswordHash    string     `json:"-"`
	EmailVerifiedAt *time.Time `json:"email_verified_at"`
}

type Organization struct {
	Base
	Name string `json:"name"`
	Slug string `gorm:"uniqueIndex;size:63" json:"slug"`
}

type Role string

const (
	RoleOwner  Role = "owner"
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

type Membership struct {
	Base
	OrgID  uuid.UUID `gorm:"type:uuid;uniqueIndex:idx_membership" json:"org_id"`
	UserID uuid.UUID `gorm:"type:uuid;uniqueIndex:idx_membership" json:"user_id"`
	Role   Role      `json:"role"`
}

type Invitation struct {
	Base
	OrgID      uuid.UUID  `gorm:"type:uuid" json:"org_id"`
	Email      string     `json:"email"`
	Role       Role       `json:"role"`
	TokenHash  string     `gorm:"uniqueIndex" json:"-"`
	InvitedBy  uuid.UUID  `gorm:"type:uuid" json:"invited_by"`
	ExpiresAt  time.Time  `json:"expires_at"`
	AcceptedAt *time.Time `json:"accepted_at"`
}

type EmailVerification struct {
	Base
	UserID     uuid.UUID  `gorm:"type:uuid" json:"user_id"`
	TokenHash  string     `gorm:"uniqueIndex" json:"-"`
	ExpiresAt  time.Time  `json:"expires_at"`
	VerifiedAt *time.Time `json:"verified_at"`
}

type PasswordReset struct {
	Base
	UserID    uuid.UUID  `gorm:"type:uuid" json:"user_id"`
	TokenHash string     `gorm:"uniqueIndex" json:"-"`
	ExpiresAt time.Time  `json:"expires_at"`
	UsedAt    *time.Time `json:"used_at"`
}

type Session struct {
	Base
	UserID           uuid.UUID  `gorm:"type:uuid" json:"user_id"`
	RefreshTokenHash string     `gorm:"uniqueIndex" json:"-"`
	UserAgent        string     `json:"user_agent"`
	IP               string     `json:"ip"`
	ExpiresAt        time.Time  `json:"expires_at"`
	RevokedAt        *time.Time `json:"revoked_at"`
}

type APIToken struct {
	Base
	UserID     uuid.UUID      `gorm:"type:uuid" json:"user_id"`
	OrgID      uuid.UUID      `gorm:"type:uuid" json:"org_id"`
	Name       string         `json:"name"`
	TokenHash  string         `gorm:"uniqueIndex" json:"-"`
	Prefix     string         `json:"prefix"`
	Scopes     pq.StringArray `gorm:"type:text[]" json:"scopes"`
	LastUsedAt *time.Time     `json:"last_used_at"`
	RevokedAt  *time.Time     `json:"revoked_at"`
}

type AppKind string

const (
	AppKindHost AppKind = "host"
	AppKindMini AppKind = "mini"
)

type App struct {
	Base
	OrgID uuid.UUID `gorm:"type:uuid;uniqueIndex:idx_app_org_slug" json:"org_id"`
	Name  string    `json:"name"`
	Slug  string    `gorm:"uniqueIndex:idx_app_org_slug" json:"slug"`
	Kind  AppKind   `json:"kind"`
	// SizeBudgetBytes is the warn-only publish budget: total reported
	// artifact size strictly above it marks the release with a warning
	// (BudgetWarning) but never fails the publish. Null = no budget.
	SizeBudgetBytes *int64 `gorm:"type:bigint" json:"size_budget_bytes"`
	BundleID        string `json:"bundle_id"`
	MinHostVersion  string `json:"min_host_version"`
	DeviceKeyHash   string `json:"-"`
}

type ReleaseStatus string

const (
	ReleaseDraft      ReleaseStatus = "draft"
	ReleasePublished  ReleaseStatus = "published"
	ReleaseSuperseded ReleaseStatus = "superseded"
	ReleaseRolledBack ReleaseStatus = "rolled_back"
	ReleaseDeleted    ReleaseStatus = "deleted"
)

type Platform string

const (
	PlatformIOS     Platform = "ios"
	PlatformAndroid Platform = "android"
)

type Runtime string

const (
	RuntimeJSC    Runtime = "jsc"
	RuntimeHermes Runtime = "hermes"
)

type Release struct {
	Base
	AppID                 uuid.UUID     `gorm:"type:uuid" json:"app_id"`
	Version               string        `json:"version"`
	Platform              Platform      `json:"platform"`
	Runtime               Runtime       `json:"runtime"`
	Status                ReleaseStatus `json:"status"`
	ReleaseChannel        string        `json:"release_channel"`
	MFManifestKey         string        `json:"mf_manifest_key"`
	PublishedAt           *time.Time    `json:"published_at"`
	RolledBackAt          *time.Time    `json:"rolled_back_at"`
	PromotedFromReleaseID *uuid.UUID    `gorm:"type:uuid" json:"promoted_from_release_id"`
	// BudgetWarning is set when publish completed but the release's total
	// artifact size strictly exceeded the app's size budget.
	BudgetWarning *BudgetWarning `gorm:"type:jsonb;serializer:json" json:"budget_warning"`
	CreatedBy     *uuid.UUID     `gorm:"type:uuid" json:"created_by"`
}

type ArtifactKind string

const (
	ArtifactManifest  ArtifactKind = "manifest"
	ArtifactContainer ArtifactKind = "container"
	ArtifactChunk     ArtifactKind = "chunk"
	ArtifactAsset     ArtifactKind = "asset"
)

type ReleaseArtifact struct {
	Base
	ReleaseID uuid.UUID    `gorm:"type:uuid;uniqueIndex:idx_release_key" json:"release_id"`
	S3Key     string       `gorm:"uniqueIndex:idx_release_key" json:"s3_key"`
	SHA256    string       `json:"sha256"`
	SizeBytes int64        `json:"size_bytes"`
	Kind      ArtifactKind `json:"kind"`
}

type Channel struct {
	Base
	AppID             uuid.UUID  `gorm:"type:uuid;uniqueIndex:idx_channel_app_name" json:"app_id"`
	Name              string     `gorm:"uniqueIndex:idx_channel_app_name" json:"name"`
	TargetReleaseID   *uuid.UUID `gorm:"type:uuid" json:"target_release_id"`
	RolloutPercentage int        `gorm:"not null;default:100" json:"rollout_percentage"`
}

// Channel target event types — one per handler path that moves or sets a
// channel pointer.
type ChannelTargetEventType string

const (
	ChannelEventTargeted   ChannelTargetEventType = "targeted"    // manual retarget (PATCH channel)
	ChannelEventPromoted   ChannelTargetEventType = "promoted"    // handlePromote moved the pointer
	ChannelEventPublished  ChannelTargetEventType = "published"   // handlePublish moved the pointer
	ChannelEventRolledBack ChannelTargetEventType = "rolled_back" // handleRollback moved the pointer
)

// ChannelTargetEvent is one immutable entry in a channel's history: the
// release the pointer now serves, who moved it, and why. Rows are never
// updated — the database trigger in migration 000004 enforces append-only.
type ChannelTargetEvent struct {
	ID        uuid.UUID              `gorm:"type:uuid;primaryKey" json:"id"`
	AppID     uuid.UUID              `gorm:"type:uuid" json:"app_id"`
	ChannelID uuid.UUID              `gorm:"type:uuid" json:"channel_id"`
	ReleaseID uuid.UUID              `gorm:"type:uuid" json:"release_id"`
	EventType ChannelTargetEventType `json:"event_type"`
	ActorID   *uuid.UUID             `gorm:"type:uuid" json:"actor_id"`
	Payload   datatypes.JSON         `gorm:"type:jsonb" json:"payload"`
	CreatedAt time.Time              `json:"created_at"`
}

// Environments are reserved channel namespaces, auto-provisioned per app at
// creation and backfilled by migration 000002. Custom channels may exist
// alongside them; these three names cannot be created manually.
const (
	EnvStaging    = "staging"
	EnvBeta       = "beta"
	EnvProduction = "production"
)

// Environments is the fixed promote order, earliest to latest.
var Environments = []string{EnvStaging, EnvBeta, EnvProduction}

// IsEnvironment reports whether name is one of the reserved environment
// channel names.
func IsEnvironment(name string) bool {
	switch name {
	case EnvStaging, EnvBeta, EnvProduction:
		return true
	}
	return false
}

// MissingEnvChannels returns the environment channels an app still needs,
// given the names it already has.
func MissingEnvChannels(existing []string) []string {
	have := make(map[string]bool, len(existing))
	for _, n := range existing {
		have[n] = true
	}
	missing := []string{}
	for _, env := range Environments {
		if !have[env] {
			missing = append(missing, env)
		}
	}
	return missing
}

// Event names for the analytics stream.
const (
	EventOpen        = "open"
	EventDownload    = "download"
	EventInstall     = "install"
	EventRollback    = "rollback"
	EventResolveMiss = "resolve_miss"
)

type AnalyticsEvent struct {
	ID            int64          `gorm:"primaryKey" json:"id"`
	OrgID         uuid.UUID      `gorm:"type:uuid" json:"org_id"`
	AppID         uuid.UUID      `gorm:"type:uuid" json:"app_id"`
	ReleaseID     *uuid.UUID     `gorm:"type:uuid" json:"release_id"`
	ClientEventID uuid.UUID      `gorm:"type:uuid;uniqueIndex" json:"client_event_id"`
	DeviceID      *uuid.UUID     `gorm:"type:uuid" json:"device_id"`
	Event         string         `json:"event"`
	Platform      string         `json:"platform"`
	AppVersion    string         `json:"app_version"`
	OccurredAt    time.Time      `json:"occurred_at"`
	Payload       datatypes.JSON `gorm:"type:jsonb" json:"payload"`
}

// Device is an anonymous install identity minted by the SDK; the SDK's UUID
// is the primary key so re-reporting upserts in place.
type Device struct {
	ID          uuid.UUID `gorm:"type:uuid;primaryKey" json:"id"`
	OrgID       uuid.UUID `gorm:"type:uuid" json:"org_id"`
	AppID       uuid.UUID `gorm:"type:uuid" json:"app_id"`
	Platform    string    `json:"platform"`
	Model       string    `json:"model"`
	OSVersion   string    `json:"os_version"`
	FirstSeenAt time.Time `json:"first_seen_at"`
	LastSeenAt  time.Time `json:"last_seen_at"`
}

func (u *User) BeforeCreate(tx *gorm.DB) error               { return ensureID(&u.ID) }
func (o *Organization) BeforeCreate(tx *gorm.DB) error       { return ensureID(&o.ID) }
func (m *Membership) BeforeCreate(tx *gorm.DB) error         { return ensureID(&m.ID) }
func (i *Invitation) BeforeCreate(tx *gorm.DB) error         { return ensureID(&i.ID) }
func (v *EmailVerification) BeforeCreate(tx *gorm.DB) error  { return ensureID(&v.ID) }
func (p *PasswordReset) BeforeCreate(tx *gorm.DB) error      { return ensureID(&p.ID) }
func (s *Session) BeforeCreate(tx *gorm.DB) error            { return ensureID(&s.ID) }
func (t *APIToken) BeforeCreate(tx *gorm.DB) error           { return ensureID(&t.ID) }
func (a *App) BeforeCreate(tx *gorm.DB) error                { return ensureID(&a.ID) }
func (r *Release) BeforeCreate(tx *gorm.DB) error            { return ensureID(&r.ID) }
func (ra *ReleaseArtifact) BeforeCreate(tx *gorm.DB) error   { return ensureID(&ra.ID) }
func (c *Channel) BeforeCreate(tx *gorm.DB) error            { return ensureID(&c.ID) }
func (e *ChannelTargetEvent) BeforeCreate(tx *gorm.DB) error { return ensureID(&e.ID) }
func (d *Device) BeforeCreate(tx *gorm.DB) error             { return ensureID(&d.ID) }

// ensureID mints a UUIDv7 primary key when the application has not set one.
func ensureID(id *uuid.UUID) error {
	if *id == uuid.Nil {
		v7, err := uuid.NewV7()
		if err != nil {
			return err
		}
		*id = v7
	}
	return nil
}
