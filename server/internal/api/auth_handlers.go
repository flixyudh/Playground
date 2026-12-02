package api

import (
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"flota/server/internal/auth"
	"flota/server/internal/domain"
)

type registerReq struct {
	Email    string `json:"email" binding:"required,email"`
	Password string `json:"password" binding:"required,min=8"`
	Name     string `json:"name"`
}

type loginReq struct {
	Email    string `json:"email" binding:"required,email"`
	Password string `json:"password" binding:"required"`
}

type tokenReq struct {
	Token string `json:"token" binding:"required"`
}

type resetReq struct {
	Token       string `json:"token" binding:"required"`
	NewPassword string `json:"new_password" binding:"required,min=8"`
}

type changePasswordReq struct {
	CurrentPassword string `json:"current_password" binding:"required"`
	NewPassword     string `json:"new_password" binding:"required,min=8"`
}

type userResp struct {
	ID              uuid.UUID  `json:"id"`
	Email           string     `json:"email"`
	Name            string     `json:"name"`
	EmailVerifiedAt *time.Time `json:"email_verified_at"`
}

func userResponse(u *domain.User) userResp {
	return userResp{ID: u.ID, Email: u.Email, Name: u.Name, EmailVerifiedAt: u.EmailVerifiedAt}
}

// handleRegister godoc
//
//	@Summary	Register a new user
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Param		body	body		registerReq	true	"Registration"
//	@Success	201		{object}	userResp
//	@Router		/api/v1/auth/register [post]
func (d Deps) handleRegister(c *gin.Context) {
	var req registerReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		fail(c, http.StatusInternalServerError, "could not hash password")
		return
	}
	user := domain.User{Email: req.Email, Name: req.Name, PasswordHash: hash}
	if err := d.db(c).Create(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			fail(c, http.StatusConflict, "email already registered")
			return
		}
		failDB(c, err)
		return
	}
	if err := d.sendEmailVerification(c, &user); err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, userResponse(&user))
}

// sendEmailVerification mints a single-use token and mails the link.
func (d Deps) sendEmailVerification(c *gin.Context, user *domain.User) error {
	raw, err := auth.RandomToken(32)
	if err != nil {
		return err
	}
	v := domain.EmailVerification{
		UserID:    user.ID,
		TokenHash: auth.HashToken(raw),
		ExpiresAt: timeNow().Add(24 * time.Hour),
	}
	if err := d.db(c).Create(&v).Error; err != nil {
		return err
	}
	link := d.Cfg.BaseURL + "/verify-email?token=" + raw
	return d.Mailer.Send(c.Request.Context(), user.Email, "Verify your FLOTA email",
		"Welcome to FLOTA. Verify your email:\n"+link+"\nThis link expires in 24 hours.")
}

// handleVerifyEmail godoc
//
//	@Summary	Verify an email address
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Param		body	body		tokenReq	true	"Verification token"
//	@Success	200		{object}	map[string]string
//	@Router		/api/v1/auth/verify-email [post]
func (d Deps) handleVerifyEmail(c *gin.Context) {
	var req tokenReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	v := domain.EmailVerification{}
	if err := d.db(c).First(&v, "token_hash = ?", auth.HashToken(req.Token)).Error; err != nil {
		fail(c, http.StatusBadRequest, "invalid verification token")
		return
	}
	if v.VerifiedAt != nil || timeNow().After(v.ExpiresAt) {
		fail(c, http.StatusBadRequest, "verification token expired or already used")
		return
	}
	now := timeNow()
	if err := d.db(c).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&v).Updates(map[string]any{"verified_at": &now}).Error; err != nil {
			return err
		}
		return tx.Model(&domain.User{}).Where("id = ?", v.UserID).Update("email_verified_at", &now).Error
	}); err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"verified": true})
}

// handleResendVerification godoc
//
//	@Summary	Resend the verification email
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Param		body	body		map[string]string	true	"Email"
//	@Success	200		{object}	map[string]string
//	@Router		/api/v1/auth/resend-verification [post]
func (d Deps) handleResendVerification(c *gin.Context) {
	var req struct {
		Email string `json:"email" binding:"required,email"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := domain.User{}
	if err := d.db(c).First(&user, "email = ?", req.Email).Error; err != nil {
		// Do not reveal whether the account exists.
		c.JSON(http.StatusOK, gin.H{"sent": true})
		return
	}
	if user.EmailVerifiedAt == nil {
		if err := d.sendEmailVerification(c, &user); err != nil {
			failDB(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"sent": true})
}

// issueSession creates the session row and sets both cookies.
func (d Deps) issueSession(c *gin.Context, user *domain.User) error {
	refresh, err := auth.RandomToken(32)
	if err != nil {
		return err
	}
	session := domain.Session{
		UserID:           user.ID,
		RefreshTokenHash: auth.HashToken(refresh),
		UserAgent:        c.Request.UserAgent(),
		IP:               c.ClientIP(),
		ExpiresAt:        timeNow().Add(d.Cfg.Cookie.RefreshTTL),
	}
	if err := d.db(c).Create(&session).Error; err != nil {
		return err
	}
	access, err := auth.SignAccessToken(d.Cfg.JWTSecret, user.ID, session.ID, d.Cfg.Cookie.AccessTTL)
	if err != nil {
		return err
	}
	auth.SetSessionCookies(c.Writer, access, refresh, d.Cfg.Cookie)
	return nil
}

// handleLogin godoc
//
//	@Summary	Log in with email and password
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Param		body	body		loginReq	true	"Credentials"
//	@Success	200		{object}	userResp
//	@Router		/api/v1/auth/login [post]
func (d Deps) handleLogin(c *gin.Context) {
	var req loginReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := domain.User{}
	if err := d.db(c).First(&user, "email = ?", req.Email).Error; err != nil {
		fail(c, http.StatusUnauthorized, "invalid email or password")
		return
	}
	ok, err := auth.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil || !ok {
		fail(c, http.StatusUnauthorized, "invalid email or password")
		return
	}
	if err := d.issueSession(c, &user); err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, userResponse(&user))
}

// handleRefresh godoc
//
//	@Summary		Rotate the refresh token and mint a new access token
//	@Description	Present the refresh cookie; the old token is invalidated (rotation). Reuse of a rotated token is rejected.
//	@Tags			auth
//	@Produce		json
//	@Success		200	{object}	map[string]string
//	@Failure		401
//	@Router			/api/v1/auth/refresh [post]
func (d Deps) handleRefresh(c *gin.Context) {
	refresh, err := c.Cookie(auth.RefreshCookieName)
	if err != nil || refresh == "" {
		fail(c, http.StatusUnauthorized, "missing refresh token")
		return
	}
	session := domain.Session{}
	if err := d.db(c).First(&session, "refresh_token_hash = ?", auth.HashToken(refresh)).Error; err != nil {
		fail(c, http.StatusUnauthorized, "invalid refresh token")
		return
	}
	if session.RevokedAt != nil || timeNow().After(session.ExpiresAt) {
		fail(c, http.StatusUnauthorized, "session expired or revoked")
		return
	}
	// Rotate: new opaque refresh token replaces the old hash; presenting the
	// old token again no longer matches anything.
	newRefresh, err := auth.RandomToken(32)
	if err != nil {
		failDB(c, err)
		return
	}
	rotated := domain.Session{
		UserID:           session.UserID,
		RefreshTokenHash: auth.HashToken(newRefresh),
		UserAgent:        session.UserAgent,
		IP:               session.IP,
		ExpiresAt:        timeNow().Add(d.Cfg.Cookie.RefreshTTL),
	}
	err = d.db(c).Transaction(func(tx *gorm.DB) error {
		// Revoke-in-place by rewriting the session row keeps one session per
		// login; the UNIQUE hash swap rejects the old token immediately.
		return tx.Model(&session).Updates(map[string]any{
			"refresh_token_hash": rotated.RefreshTokenHash,
			"expires_at":         rotated.ExpiresAt,
			"user_agent":         rotated.UserAgent,
			"ip":                 rotated.IP,
		}).Error
	})
	if err != nil {
		failDB(c, err)
		return
	}
	user := domain.User{}
	if err := d.db(c).First(&user, "id = ?", session.UserID).Error; err != nil {
		fail(c, http.StatusUnauthorized, "invalid session")
		return
	}
	access, err := auth.SignAccessToken(d.Cfg.JWTSecret, user.ID, session.ID, d.Cfg.Cookie.AccessTTL)
	if err != nil {
		failDB(c, err)
		return
	}
	auth.SetSessionCookies(c.Writer, access, newRefresh, d.Cfg.Cookie)
	c.JSON(http.StatusOK, userResponse(&user))
}

// handleLogout godoc
//
//	@Summary	Revoke the current session
//	@Tags		auth
//	@Produce	json
//	@Success	200	{object}	map[string]string
//	@Router		/api/v1/auth/logout [post]
func (d Deps) handleLogout(c *gin.Context) {
	if refresh, err := c.Cookie(auth.RefreshCookieName); err == nil && refresh != "" {
		d.db(c).Model(&domain.Session{}).
			Where("refresh_token_hash = ? AND revoked_at IS NULL", auth.HashToken(refresh)).
			Update("revoked_at", timeNow())
	}
	auth.ClearSessionCookies(c.Writer, d.Cfg.Cookie)
	c.JSON(http.StatusOK, gin.H{"logged_out": true})
}

// handleForgotPassword godoc
//
//	@Summary	Request a password-reset email
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Success	200	{object}	map[string]string
//	@Router		/api/v1/auth/forgot-password [post]
func (d Deps) handleForgotPassword(c *gin.Context) {
	var req struct {
		Email string `json:"email" binding:"required,email"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := domain.User{}
	if err := d.db(c).First(&user, "email = ?", req.Email).Error; err != nil {
		// Existence is not disclosed.
		c.JSON(http.StatusOK, gin.H{"sent": true})
		return
	}
	raw, err := auth.RandomToken(32)
	if err != nil {
		failDB(c, err)
		return
	}
	reset := domain.PasswordReset{
		UserID:    user.ID,
		TokenHash: auth.HashToken(raw),
		ExpiresAt: timeNow().Add(time.Hour),
	}
	if err := d.db(c).Create(&reset).Error; err != nil {
		failDB(c, err)
		return
	}
	link := d.Cfg.BaseURL + "/reset-password?token=" + raw
	if err := d.Mailer.Send(c.Request.Context(), user.Email, "Reset your FLOTA password",
		"Reset your password (single-use, expires in 1 hour):\n"+link+"\nIf you did not request this, ignore this email."); err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"sent": true})
}

// handleResetPassword godoc
//
//	@Summary	Reset a password with a single-use token
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Param		body	body		resetReq	true	"Reset"
//	@Success	200		{object}	map[string]string
//	@Router		/api/v1/auth/reset-password [post]
func (d Deps) handleResetPassword(c *gin.Context) {
	var req resetReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	reset := domain.PasswordReset{}
	if err := d.db(c).First(&reset, "token_hash = ?", auth.HashToken(req.Token)).Error; err != nil {
		fail(c, http.StatusBadRequest, "invalid reset token")
		return
	}
	if reset.UsedAt != nil || timeNow().After(reset.ExpiresAt) {
		fail(c, http.StatusBadRequest, "reset token expired or already used")
		return
	}
	hash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		failDB(c, err)
		return
	}
	now := timeNow()
	err = d.db(c).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&reset).Updates(map[string]any{"used_at": &now}).Error; err != nil {
			return err
		}
		if err := tx.Model(&domain.User{}).Where("id = ?", reset.UserID).Update("password_hash", hash).Error; err != nil {
			return err
		}
		// Every existing session dies with a reset.
		return tx.Model(&domain.Session{}).Where("user_id = ? AND revoked_at IS NULL", reset.UserID).
			Update("revoked_at", now).Error
	})
	if err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"reset": true})
}

// handleChangePassword godoc
//
//	@Summary	Change the current user's password
//	@Tags		auth
//	@Accept		json
//	@Produce	json
//	@Param		body	body		changePasswordReq	true	"Change"
//	@Success	200		{object}	map[string]string
//	@Router		/api/v1/auth/change-password [post]
func (d Deps) handleChangePassword(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	var req changePasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	ok, err := auth.VerifyPassword(req.CurrentPassword, user.PasswordHash)
	if err != nil || !ok {
		fail(c, http.StatusForbidden, "current password is incorrect")
		return
	}
	hash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		failDB(c, err)
		return
	}
	if err := d.db(c).Model(user).Update("password_hash", hash).Error; err != nil {
		failDB(c, err)
		return
	}
	// Password change revokes every session, including the current one;
	// the caller must sign in again.
	if err := d.db(c).Model(&domain.Session{}).Where("user_id = ? AND revoked_at IS NULL", user.ID).
		Update("revoked_at", timeNow()).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"changed": true})
}

// handleMe godoc
//
//	@Summary	Current user and memberships
//	@Tags		auth
//	@Produce	json
//	@Success	200	{object}	map[string]any
//	@Router		/api/v1/me [get]
func (d Deps) handleMe(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	memberships := []domain.Membership{}
	d.db(c).Where("user_id = ?", user.ID).Find(&memberships)
	orgs := make([]gin.H, 0, len(memberships))
	for _, m := range memberships {
		org := domain.Organization{}
		if err := d.db(c).First(&org, "id = ?", m.OrgID).Error; err == nil {
			orgs = append(orgs, gin.H{"org": org, "role": m.Role})
		}
	}
	c.JSON(http.StatusOK, gin.H{"user": userResponse(user), "orgs": orgs})
}
