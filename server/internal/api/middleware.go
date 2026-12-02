package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"flota/server/internal/auth"
	"flota/server/internal/domain"
)

// Context keys set by middleware.
const (
	ctxUser       = "auth.user"
	ctxMembership = "auth.membership"
	ctxOrg        = "auth.org"
	ctxApp        = "device.app"
	ctxSession    = "auth.session"
)

// db returns the request-scoped DB handle: every query honors the caller's
// context for cancellation and timeouts.
func (d Deps) db(c *gin.Context) *gorm.DB {
	return d.DB.WithContext(c.Request.Context())
}

// requireUser authenticates via http-only access-JWT cookie (dashboard/CLI)
// or Authorization: Bearer API token (automation). 401 otherwise.
func (d Deps) requireUser() gin.HandlerFunc {
	return func(c *gin.Context) {
		// Bearer API token first.
		if h := c.GetHeader("Authorization"); strings.HasPrefix(h, "Bearer ") {
			raw := strings.TrimPrefix(h, "Bearer ")
			tok, err := d.apiTokenFor(c, raw)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid API token"})
				return
			}
			user := domain.User{}
			if err := d.db(c).First(&user, "id = ?", tok.UserID).Error; err != nil {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid API token"})
				return
			}
			c.Set(ctxUser, &user)
			c.Next()
			return
		}

		// Session access-token cookie.
		tok, err := c.Cookie(auth.AccessCookieName)
		if err != nil || tok == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
			return
		}
		claims, err := auth.ParseAccessToken(d.Cfg.JWTSecret, tok)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired session"})
			return
		}
		// Session revocation takes effect immediately: the session row must
		// still be live, not just the JWT.
		session := domain.Session{}
		if err := d.db(c).First(&session, "id = ? AND revoked_at IS NULL AND expires_at > now()", claims.SessionID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "session revoked or expired"})
			return
		}
		user := domain.User{}
		if err := d.db(c).First(&user, "id = ?", claims.UserID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired session"})
			return
		}
		c.Set(ctxUser, &user)
		// Cookie auth has a session row behind it; the sessions API flags it
		// as current. Bearer API-token callers have no session.
		c.Set(ctxSession, &session)
		c.Next()
	}
}

// apiTokenFor resolves a raw Bearer token to its row, bumping last_used_at.
// A failed last_used_at bump is logged and non-fatal: the token is valid.
func (d Deps) apiTokenFor(c *gin.Context, raw string) (*domain.APIToken, error) {
	tok := domain.APIToken{}
	if err := d.db(c).First(&tok, "token_hash = ? AND revoked_at IS NULL", auth.HashToken(raw)).Error; err != nil {
		return nil, err
	}
	now := timeNow()
	if err := d.db(c).Model(&tok).Update("last_used_at", &now).Error; err != nil {
		c.Error(err) //nolint:errcheck — surfaced to gin's error log, not to auth
	}
	return &tok, nil
}

// orgContext is everything an org-scoped handler needs.
type orgContext struct {
	Org        *domain.Organization
	Membership *domain.Membership
	User       *domain.User
}

// requireMember resolves :slug and the caller's membership, enforcing perm.
// Cross-org probing 404s — existence is not disclosed to non-members.
func (d Deps) requireMember(perm string) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := c.MustGet(ctxUser).(*domain.User)
		slug := c.Param("slug")

		org := domain.Organization{}
		if err := d.db(c).First(&org, "slug = ?", slug).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "organization not found"})
			return
		}
		m := domain.Membership{}
		if err := d.db(c).First(&m, "org_id = ? AND user_id = ?", org.ID, user.ID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "organization not found"})
			return
		}
		if err := domain.CanPerform(m.Role, perm); err != nil {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": err.Error()})
			return
		}
		c.Set(ctxOrg, &org)
		c.Set(ctxMembership, &m)
		c.Next()
	}
}

// org returns the org context set by requireMember.
func orgOf(c *gin.Context) *orgContext {
	return &orgContext{
		Org:        c.MustGet(ctxOrg).(*domain.Organization),
		Membership: c.MustGet(ctxMembership).(*domain.Membership),
		User:       c.MustGet(ctxUser).(*domain.User),
	}
}

// appOf resolves the :app param under the caller's org (404 cross-org).
func (d Deps) appOf(c *gin.Context, org *domain.Organization) (*domain.App, bool) {
	app := domain.App{}
	if err := d.db(c).First(&app, "org_id = ? AND slug = ?", org.ID, c.Param("app")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "app not found"})
		return nil, false
	}
	return &app, true
}

// releaseAction authorizes a release-id-addressed action: the release's
// org must match the caller's membership and role. Cross-org → 404.
func (d Deps) releaseAction(perm string) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := c.MustGet(ctxUser).(*domain.User)
		relID := uuid.UUID{}
		if err := relIDUnmarshal(c.Param("id"), &relID); err != nil {
			c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "invalid release id"})
			return
		}
		rel := domain.Release{}
		if err := d.db(c).First(&rel, "id = ?", relID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "release not found"})
			return
		}
		app := domain.App{}
		if err := d.db(c).First(&app, "id = ?", rel.AppID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "release not found"})
			return
		}
		m := domain.Membership{}
		if err := d.db(c).First(&m, "org_id = ? AND user_id = ?", app.OrgID, user.ID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "release not found"})
			return
		}
		if err := domain.CanPerform(m.Role, perm); err != nil {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": err.Error()})
			return
		}
		c.Set(ctxApp, &app)
		c.Next()
	}
}

// requireAppKey authenticates device endpoints via X-FloTA-App-Key.
func (d Deps) requireAppKey() gin.HandlerFunc {
	return func(c *gin.Context) {
		key := c.GetHeader(auth.APIKeyHeader)
		if key == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "missing " + auth.APIKeyHeader})
			return
		}
		app := domain.App{}
		if err := d.db(c).First(&app, "device_key_hash = ?", auth.HashToken(key)).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unknown app key"})
			return
		}
		c.Set(ctxApp, &app)
		c.Next()
	}
}

// deviceApp returns the app set by requireAppKey / releaseAction.
func deviceApp(c *gin.Context) *domain.App {
	return c.MustGet(ctxApp).(*domain.App)
}
