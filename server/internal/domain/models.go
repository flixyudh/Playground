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

// User is an authenticated account, identified by a unique email.
type User struct {
	Base
	Email           string     `gorm:"uniqueIndex;size:320" json:"email"`
	Name            string     `json:"name"`
	PasswordHash    string     `json:"-"`
	EmailVerifiedAt *time.Time `json:"email_verified_at"`
}

// Organization is a tenant: apps, memberships, and API tokens all scope to it.
type Organization struct {
	Base
	Name string `json:"name"`
	Slug string `gorm:"uniqueIndex;size:63" json:"slug"`
}

// Role is a display-only membership label (owner/admin/member). Org membership
// is the access boundary; every role may perform every action (spec OD-2).
type Role string

const (
	RoleOwner  Role = "owner"
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

// Membership links a user to an organization with a display-only Role.
type Membership struct {
	Base
	OrgID  uuid.UUID `gorm:"type:uuid;uniqueIndex:idx_membership" json:"org_id"`
	UserID uuid.UUID `gorm:"type:uuid;uniqueIndex:idx_membership" json:"user_id"`
	Role   Role      `json:"role"`
}

// Invitation is a single-use, token-hashed offer to join an org with a role.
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

// EmailVerification is a single-use token proving ownership of an email.
type EmailVerification struct {
	Base
	UserID     uuid.UUID  `gorm:"type:uuid" json:"user_id"`
	TokenHash  string     `gorm:"uniqueIndex" json:"-"`
	ExpiresAt  time.Time  `json:"expires_at"`
	VerifiedAt *time.Time `json:"verified_at"`
}

// PasswordReset is a single-use, expiring token for password resets.
type PasswordReset struct {
	Base
	UserID    uuid.UUID  `gorm:"type:uuid" json:"user_id"`
	TokenHash string     `gorm:"uniqueIndex" json:"-"`
	ExpiresAt time.Time  `json:"expires_at"`
	UsedAt    *time.Time `json:"used_at"`
}

// Session is a refresh-token session backing the cookie auth flow.
type Session struct {
	Base
	UserID           uuid.UUID  `gorm:"type:uuid" json:"user_id"`
	RefreshTokenHash string     `gorm:"uniqueIndex" json:"-"`
	UserAgent        string     `json:"user_agent"`
	IP               string     `json:"ip"`
	ExpiresAt        time.Time  `json:"expires_at"`
	RevokedAt        *time.Time `json:"revoked_at"`
}

// APIToken is an org-scoped Bearer token for automation callers.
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

// AppKind discriminates host applications from mini apps.
type AppKind string

const (
	AppKindHost AppKind = "host"
	AppKindMini AppKind = "mini"
)

// App is a registered application (host or mini) inside an org.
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

// ReleaseStatus is the release lifecycle state (see lifecycle.go).
type ReleaseStatus string

const (
	ReleaseDraft      ReleaseStatus = "draft"
	ReleasePublished  ReleaseStatus = "published"
	ReleaseSuperseded ReleaseStatus = "superseded"
	ReleaseRolledBack ReleaseStatus = "rolled_back"
	ReleaseDeleted    ReleaseStatus = "deleted"
)

// Platform is the device OS a release targets.
type Platform string

const (
	PlatformIOS     Platform = "ios"
	PlatformAndroid Platform = "android"
)

// Runtime is the JS engine a release was built for.
type Runtime string

const (
	RuntimeJSC    Runtime = "jsc"
	RuntimeHermes Runtime = "hermes"
)

// Release is one versioned bundle build of an app on a platform/runtime.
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

// ArtifactKind classifies a release's stored artifacts.
type ArtifactKind string

const (
	ArtifactManifest  ArtifactKind = "manifest"
	ArtifactContainer ArtifactKind = "container"
	ArtifactChunk     ArtifactKind = "chunk"
	ArtifactAsset     ArtifactKind = "asset"
)

// ReleaseArtifact is one stored blob (manifest, container, chunk, asset)
// belonging to a release, keyed by (release, s3_key).
type ReleaseArtifact struct {
	Base
	ReleaseID uuid.UUID    `gorm:"type:uuid;uniqueIndex:idx_release_key" json:"release_id"`
	S3Key     string       `gorm:"uniqueIndex:idx_release_key" json:"s3_key"`
	SHA256    string       `json:"sha256"`
	SizeBytes int64        `json:"size_bytes"`
	Kind      ArtifactKind `json:"kind"`
}

// Channel is a named pointer on an app to the release devices resolve;
// a rollout percentage stages it device-stably.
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

// AnalyticsEvent is one entry in the append-only analytics stream.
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

// BeforeCreate mints the event's UUIDv7 primary key when unset; the struct
// does not embed Base, so it carries its own hook.
func (e *ChannelTargetEvent) BeforeCreate(tx *gorm.DB) error { return ensureID(&e.ID) }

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

// BeforeCreate mints a UUIDv7 primary key when the application has not set
// one; defined once here and promoted to every model that embeds Base.
func (b *Base) BeforeCreate(tx *gorm.DB) error { return ensureID(&b.ID) }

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
