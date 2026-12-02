package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"flota/server/internal/domain"
	"flota/server/internal/mailer"
	"flota/server/internal/storage"
)

// Deps carries the collaborators every handler needs.
type Deps struct {
	DB     *gorm.DB
	Mailer mailer.Mailer
	Store  *storage.Client
	Cfg    Config
}

// New builds the router with every route and middleware wired.
func New(d Deps) *gin.Engine {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())

	r.GET("/healthz", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) })

	api := r.Group("/api/v1")

	// Auth — public.
	authG := api.Group("/auth")
	{
		authG.POST("/register", d.handleRegister)
		authG.POST("/login", d.handleLogin)
		authG.POST("/refresh", d.handleRefresh)
		authG.POST("/verify-email", d.handleVerifyEmail)
		authG.POST("/resend-verification", d.handleResendVerification)
		authG.POST("/forgot-password", d.handleForgotPassword)
		authG.POST("/reset-password", d.handleResetPassword)
	}

	// Authenticated user surface.
	api.GET("/me", d.requireUser(), d.handleMe)
	api.GET("/me/sessions", d.requireUser(), d.handleListSessions)
	api.DELETE("/me/sessions/:id", d.requireUser(), d.handleRevokeSession)
	authedAuth := api.Group("/auth")
	authedAuth.Use(d.requireUser())
	{
		authedAuth.POST("/logout", d.handleLogout)
		authedAuth.POST("/change-password", d.handleChangePassword)
	}

	// Invitations accept (token-based, pre- or post-login).
	api.POST("/invitations/accept", d.requireUser(), d.handleAcceptInvitation)

	// Org-scoped routes: :slug resolved + membership checked, role-gated inside.
	orgs := api.Group("/orgs")
	orgs.Use(d.requireUser())
	{
		orgs.POST("", d.handleCreateOrg)
		orgs.GET("", d.handleListOrgs)
		orgs.GET("/:slug", d.requireMember(domain.PermReadOrg), d.handleGetOrg)
		orgs.PATCH("/:slug", d.requireMember(domain.PermManageOrg), d.handleUpdateOrg)
		orgs.DELETE("/:slug", d.requireMember(domain.PermManageOrg), d.handleDeleteOrg)

		members := orgs.Group("/:slug/members")
		members.Use(d.requireMember(domain.PermReadOrg))
		{
			members.GET("", d.handleListMembers)
			members.POST("", d.requireMember(domain.PermManageMembers), d.handleAddMember)
			members.PATCH("/:userID", d.requireMember(domain.PermManageMembers), d.handleSetMemberRole)
			members.DELETE("/:userID", d.requireMember(domain.PermManageMembers), d.handleRemoveMember)
		}

		inv := orgs.Group("/:slug/invitations")
		{
			inv.GET("", d.requireMember(domain.PermManageMembers), d.handleListInvitations)
			inv.POST("", d.requireMember(domain.PermManageMembers), d.handleCreateInvitation)
		}

		tokens := orgs.Group("/:slug/api-tokens")
		{
			tokens.POST("", d.requireMember(domain.PermMintAPIToken), d.handleCreateAPIToken)
			tokens.GET("", d.requireMember(domain.PermReadOrg), d.handleListAPITokens)
			tokens.DELETE("/:id", d.requireMember(domain.PermMintAPIToken), d.handleRevokeAPIToken)
		}

		apps := orgs.Group("/:slug/apps")
		apps.Use(d.requireMember(domain.PermReadOrg))
		{
			apps.GET("", d.handleListApps)
			apps.POST("", d.requireMember(domain.PermManageApps), d.handleCreateApp)
			apps.GET("/:app", d.handleGetApp)
			apps.PATCH("/:app", d.requireMember(domain.PermManageApps), d.handleUpdateApp)
			apps.DELETE("/:app", d.requireMember(domain.PermManageApps), d.handleDeleteApp)
			apps.POST("/:app/device-key", d.requireMember(domain.PermManageApps), d.handleMintDeviceKey)

			apps.GET("/:app/channels", d.handleListChannels)
			apps.POST("/:app/channels", d.requireMember(domain.PermManageApps), d.handleCreateChannel)
			apps.GET("/:app/devices", d.handleListDevices)
			apps.PATCH("/:app/channels/:channel", d.requireMember(domain.PermManageApps), d.handleUpdateChannel)
			apps.GET("/:app/channels/:channel/history", d.requireMember(domain.PermReadOrg), d.handleChannelHistory)

			releases := apps.Group("/:app/releases")
			{
				releases.GET("", d.handleListReleases)
				releases.POST("", d.requireMember(domain.PermUploadDraft), d.handleCreateRelease)
				releases.POST("/:id/promote", d.requireMember(domain.PermPublishRelease), d.handlePromote)
			}
			apps.GET("/:app/analytics", d.handleAppAnalytics)
		}
	}

	// Release lifecycle actions (id-addressed).
	rel := api.Group("/releases")
	rel.Use(d.requireUser())
	{
		rel.POST("/:id/complete-upload", d.releaseAction(domain.PermUploadDraft), d.handleCompleteUpload)
		rel.POST("/:id/publish", d.releaseAction(domain.PermPublishRelease), d.handlePublish)
		rel.POST("/:id/rollback", d.releaseAction(domain.PermPublishRelease), d.handleRollback)
		rel.DELETE("/:id", d.releaseAction(domain.PermPublishRelease), d.handleDeleteRelease)
		rel.GET("/:id", d.releaseAction(domain.PermReadOrg), d.handleGetRelease)
	}

	// Device surface — per-app key auth, not user identity.
	dev := r.Group("/device/v1")
	{
		dev.GET("/resolve", d.requireAppKey(), d.handleResolve)
		dev.POST("/events", d.requireAppKey(), d.handleIngestEvents)
		dev.GET("/bundles/*key", d.requireAppKey(), d.handleFetchBundle)
	}

	// Swagger (generated docs).
	r.GET("/swagger/*any", ginSwaggerWrap())

	return r
}
