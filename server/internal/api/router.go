package api

import (
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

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
	r.Use(gin.Logger(), gin.Recovery(), securityHeaders())

	r.GET("/healthz", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) })

	api := r.Group("/api/v1")

	// Auth — public. Per-IP rate limiting runs first: login/registration
	// are the brute-force surface, and the limiter must see the attempt
	// even when the handler rejects it.
	authG := api.Group("/auth")
	authG.Use(d.rateLimitOrNoop(d.Cfg.RateLimits.AuthPerMin, ipKey))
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
		// Org-wide channels listing backs the dashboard's top-level Channels
		// page; per-app management stays on the apps subtree below.
		orgs.GET("/:slug/channels", d.requireMember(domain.PermReadOrg), d.handleListOrgChannels)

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

	// Device surface — per-app key auth, not user identity. The limiter
	// sits after requireAppKey so buckets key on the authenticated app,
	// not the raw IP.
	dev := r.Group("/device/v1")
	{
		dev.GET("/resolve", d.requireAppKey(), d.deviceLimit(), d.handleResolve)
		dev.POST("/events", d.requireAppKey(), d.deviceLimit(), d.handleIngestEvents)
		dev.GET("/bundles/*key", d.requireAppKey(), d.deviceLimit(), d.handleFetchBundle)
	}

	// Swagger (generated docs) — mounted only when explicitly enabled so
	// production does not expose the API surface by default.
	if d.Cfg.EnableSwagger {
		r.GET("/swagger/*any", ginSwaggerWrap())
	}

	// Built Docusaurus docs (F2, Replay mx7dgkrv): served same-origin at
	// /docs when FLOTA_DOCS_DIR is set and exists. Files are served as-is —
	// Docusaurus emits real paths (no SPA fallback). Registered before the
	// dashboard's NoRoute fallback so /docs keeps precedence; unset or
	// missing dir leaves the router exactly as before.
	if dir := os.Getenv("FLOTA_DOCS_DIR"); dir != "" {
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			r.GET("/docs", staticDirHandler(dir))
			r.GET("/docs/*any", staticDirHandler(dir))
		}
	}

	// Built dashboard (compose/production shape): served same-origin when
	// FLOTA_DASHBOARD_DIR is set and exists. Registered last — API, device,
	// swagger, and healthz routes above keep absolute precedence. Unset or
	// missing dir leaves the router exactly as before.
	if dir := os.Getenv("FLOTA_DASHBOARD_DIR"); dir != "" {
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			r.NoRoute(spaHandler(dir))
		}
	}

	return r
}

// staticDirHandler serves files from dir as-is. Unlike spaHandler there is
// no fallback: a path that misses is a real 404 (Docusaurus emits real
// paths). Directory-root requests resolve to that directory's index.html —
// resolving the file here (instead of http.FileServer) avoids the standard
// server's trailing-slash redirects, which would escape the /docs mount.
func staticDirHandler(dir string) gin.HandlerFunc {
	fs := os.DirFS(dir)
	return func(c *gin.Context) {
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.JSON(http.StatusMethodNotAllowed, gin.H{"error": "method not allowed"})
			return
		}
		// /docs and /docs/ resolve to the site index; anything else keeps
		// its path relative to the docs root.
		rel := strings.TrimPrefix(c.Request.URL.Path, "/docs")
		rel = strings.TrimPrefix(rel, "/")
		if rel == "" {
			rel = "index.html"
		}
		// Docusaurus's trailingSlash:false emits intro.html for the
		// extensionless URL /docs/intro — an extensionless miss with an
		// .html sibling is a real page, not a 404.
		if _, err := fs.Open(rel); err != nil && path.Ext(rel) == "" {
			if f, htmlErr := fs.Open(rel + ".html"); htmlErr == nil {
				f.Close()
				rel += ".html"
			}
		}
		f, err := fs.Open(rel)
		if err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}
		info, statErr := f.Stat()
		f.Close()
		if statErr != nil || info.IsDir() {
			rel = path.Join(rel, "index.html")
		}
		http.ServeFileFS(c.Writer, c.Request, fs, rel)
	}
}

// spaHandler serves static files from dir with an SPA fallback: paths that
// do not match a file fall through to index.html so client-side routes work
// on deep links. Only reached for routes nothing else claimed (NoRoute), and
// non-GET requests get 405 rather than the app shell.
func spaHandler(dir string) gin.HandlerFunc {
	fs := os.DirFS(dir)
	fileServer := http.FileServer(http.FS(fs))
	return func(c *gin.Context) {
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.JSON(http.StatusMethodNotAllowed, gin.H{"error": "method not allowed"})
			return
		}
		path := strings.TrimPrefix(c.Request.URL.Path, "/")
		if path == "" {
			path = "index.html"
		}
		if _, err := fs.Open(path); err != nil {
			// A path with a file extension is an asset reference, not a
			// client-side route: a miss is a real 404. Extension-less paths
			// are SPA routes and get the app shell.
			if ext := filepath.Ext(path); ext != "" && ext != ".html" {
				c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
				return
			}
			c.Request.URL.Path = "/"
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}
		fileServer.ServeHTTP(c.Writer, c.Request)
	}
}
