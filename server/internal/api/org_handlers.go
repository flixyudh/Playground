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

type createOrgReq struct {
	Name string `json:"name" binding:"required"`
	Slug string `json:"slug"`
}

// handleCreateOrg godoc
//
//	@Summary	Create an organization; creator becomes owner
//	@Tags		orgs
//	@Accept		json
//	@Produce	json
//	@Param		body	body		createOrgReq	true	"Organization"
//	@Success	201		{object}	domain.Organization
//	@Router		/api/v1/orgs [post]
func (d Deps) handleCreateOrg(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	var req createOrgReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	slug := slugify(req.Slug)
	if slug == "" {
		slug = slugify(req.Name)
	}
	if slug == "" {
		fail(c, http.StatusBadRequest, "organization needs a name or slug")
		return
	}
	org := domain.Organization{Name: req.Name, Slug: slug}
	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&org).Error; err != nil {
			return err
		}
		return tx.Create(&domain.Membership{OrgID: org.ID, UserID: user.ID, Role: domain.RoleOwner}).Error
	})
	if err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			fail(c, http.StatusConflict, "organization slug already taken")
			return
		}
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, org)
}

// handleListOrgs godoc
//
//	@Summary	List the caller's organizations
//	@Tags		orgs
//	@Produce	json
//	@Success	200	{array}	domain.Organization
//	@Router		/api/v1/orgs [get]
func (d Deps) handleListOrgs(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	orgs := []domain.Organization{}
	d.db(c).Joins("JOIN memberships m ON m.org_id = organizations.id").
		Where("m.user_id = ?", user.ID).
		Find(&orgs)
	c.JSON(http.StatusOK, orgs)
}

// handleGetOrg godoc
//
//	@Summary	Get an organization by slug (members only)
//	@Tags		orgs
//	@Produce	json
//	@Success	200	{object}	domain.Organization
//	@Failure	404	{object}	map[string]string
//	@Router		/api/v1/orgs/{slug} [get]
func (d Deps) handleGetOrg(c *gin.Context) {
	ctx := orgOf(c)
	count := int64(0)
	d.db(c).Model(&domain.Membership{}).Where("org_id = ?", ctx.Org.ID).Count(&count)
	c.JSON(http.StatusOK, gin.H{"org": ctx.Org, "member_count": count, "role": ctx.Membership.Role})
}

// handleUpdateOrg godoc
//
//	@Summary	Update organization name (owner)
//	@Tags		orgs
//	@Accept		json
//	@Produce	json
//	@Success	200	{object}	domain.Organization
//	@Router		/api/v1/orgs/{slug} [patch]
func (d Deps) handleUpdateOrg(c *gin.Context) {
	ctx := orgOf(c)
	var req struct {
		Name string `json:"name" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	ctx.Org.Name = req.Name
	if err := d.db(c).Model(ctx.Org).Update("name", req.Name).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, ctx.Org)
}

// handleDeleteOrg godoc
//
//	@Summary	Delete the organization (owner)
//	@Tags		orgs
//	@Success	200	{object}	map[string]string
//	@Router		/api/v1/orgs/{slug} [delete]
func (d Deps) handleDeleteOrg(c *gin.Context) {
	ctx := orgOf(c)
	if err := d.db(c).Delete(ctx.Org).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

type memberResp struct {
	ID     uuid.UUID   `json:"id"`
	Email  string      `json:"email"`
	Name   string      `json:"name"`
	Role   domain.Role `json:"role"`
	UserID uuid.UUID   `json:"user_id"`
}

// handleListMembers godoc
//
//	@Summary	List organization members
//	@Tags		members
//	@Produce	json
//	@Success	200	{array}	memberResp
//	@Router		/api/v1/orgs/{slug}/members [get]
func (d Deps) handleListMembers(c *gin.Context) {
	ctx := orgOf(c)
	rows := []struct {
		domain.User
		Role domain.Role
	}{}
	if err := d.db(c).Table("memberships").
		Select("users.*, memberships.role AS \"role\"").
		Joins("JOIN users ON users.id = memberships.user_id").
		Where("memberships.org_id = ?", ctx.Org.ID).
		Find(&rows).Error; err != nil {
		failDB(c, err)
		return
	}
	out := make([]memberResp, 0, len(rows))
	for _, r := range rows {
		out = append(out, memberResp{ID: r.User.ID, Email: r.User.Email, Name: r.User.Name, Role: r.Role, UserID: r.User.ID})
	}
	c.JSON(http.StatusOK, out)
}

type addMemberReq struct {
	Email string `json:"email" binding:"required,email"`
	Role  string `json:"role" binding:"required"`
}

// handleAddMember godoc
//
//	@Summary	Add an existing user as a member (owner)
//	@Tags		members
//	@Accept		json
//	@Produce	json
//	@Success	201	{object}	memberResp
//	@Router		/api/v1/orgs/{slug}/members [post]
func (d Deps) handleAddMember(c *gin.Context) {
	ctx := orgOf(c)
	var req addMemberReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	role := domain.Role(req.Role)
	if err := domain.CanSetRole(ctx.Membership.Role, domain.RoleMember, role); err != nil {
		fail(c, http.StatusForbidden, err.Error())
		return
	}
	target := domain.User{}
	if err := d.db(c).First(&target, "email = ?", req.Email).Error; err != nil {
		fail(c, http.StatusNotFound, "no user with that email; send an invitation instead")
		return
	}
	m := domain.Membership{OrgID: ctx.Org.ID, UserID: target.ID, Role: role}
	if err := d.db(c).Create(&m).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			fail(c, http.StatusConflict, "already a member")
			return
		}
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, memberResp{ID: target.ID, Email: target.Email, Name: target.Name, Role: role, UserID: target.ID})
}

type setRoleReq struct {
	Role string `json:"role" binding:"required"`
}

// handleSetMemberRole godoc
//
//	@Summary	Change a member's role (owner; admins manage admins/members)
//	@Tags		members
//	@Accept		json
//	@Produce	json
//	@Success	200	{object}	memberResp
//	@Router		/api/v1/orgs/{slug}/members/{userID} [patch]
func (d Deps) handleSetMemberRole(c *gin.Context) {
	ctx := orgOf(c)
	var req setRoleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	targetID, err := uuid.Parse(c.Param("userID"))
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid user id")
		return
	}
	target := domain.Membership{}
	if err := d.db(c).First(&target, "org_id = ? AND user_id = ?", ctx.Org.ID, targetID).Error; err != nil {
		fail(c, http.StatusNotFound, "member not found")
		return
	}
	want := domain.Role(req.Role)
	// An admin can never demote or remove an owner; owners can.
	if err := domain.CanSetRole(ctx.Membership.Role, target.Role, want); err != nil {
		fail(c, http.StatusForbidden, err.Error())
		return
	}
	if err := d.db(c).Model(&target).Update("role", want).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, memberResp{ID: targetID, UserID: targetID, Role: want})
}

// handleRemoveMember godoc
//
//	@Summary	Remove a member (owner; admins remove members)
//	@Tags		members
//	@Success	200	{object}	map[string]string
//	@Router		/api/v1/orgs/{slug}/members/{userID} [delete]
func (d Deps) handleRemoveMember(c *gin.Context) {
	ctx := orgOf(c)
	targetID, err := uuid.Parse(c.Param("userID"))
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid user id")
		return
	}
	target := domain.Membership{}
	if err := d.db(c).First(&target, "org_id = ? AND user_id = ?", ctx.Org.ID, targetID).Error; err != nil {
		fail(c, http.StatusNotFound, "member not found")
		return
	}
	if err := domain.CanRemoveMember(ctx.Membership.Role, target.Role); err != nil {
		fail(c, http.StatusForbidden, err.Error())
		return
	}
	if err := d.db(c).Delete(&target).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"removed": true})
}

type createInvitationReq struct {
	Email string `json:"email" binding:"required,email"`
	Role  string `json:"role" binding:"required"`
}

// handleCreateInvitation godoc
//
//	@Summary	Invite someone by email (owner)
//	@Tags		invitations
//	@Accept		json
//	@Produce	json
//	@Success	201	{object}	domain.Invitation
//	@Router		/api/v1/orgs/{slug}/invitations [post]
func (d Deps) handleCreateInvitation(c *gin.Context) {
	ctx := orgOf(c)
	var req createInvitationReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	role := domain.Role(req.Role)
	if err := domain.CanSetRole(ctx.Membership.Role, domain.RoleMember, role); err != nil {
		fail(c, http.StatusForbidden, err.Error())
		return
	}
	raw, err := auth.RandomToken(32)
	if err != nil {
		failDB(c, err)
		return
	}
	inv := domain.Invitation{
		OrgID:     ctx.Org.ID,
		Email:     req.Email,
		Role:      role,
		TokenHash: auth.HashToken(raw),
		InvitedBy: ctx.User.ID,
		ExpiresAt: timeNow().Add(7 * 24 * time.Hour),
	}
	if err := d.db(c).Create(&inv).Error; err != nil {
		failDB(c, err)
		return
	}
	link := d.Cfg.BaseURL + "/invite/" + raw
	if err := d.Mailer.Send(c.Request.Context(), inv.Email, "You're invited to "+ctx.Org.Name+" on FLOTA",
		ctx.User.Name+" invited you to "+ctx.Org.Name+" as "+string(role)+".\nAccept: "+link+"\nThis link expires in 7 days."); err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, inv)
}

// handleListInvitations godoc
//
//	@Summary	List pending invitations (owner)
//	@Tags		invitations
//	@Produce	json
//	@Success	200	{array}	domain.Invitation
//	@Router		/api/v1/orgs/{slug}/invitations [get]
func (d Deps) handleListInvitations(c *gin.Context) {
	ctx := orgOf(c)
	invs := []domain.Invitation{}
	d.db(c).Where("org_id = ? AND accepted_at IS NULL AND expires_at > now()", ctx.Org.ID).Find(&invs)
	c.JSON(http.StatusOK, invs)
}

// handleAcceptInvitation godoc
//
//	@Summary	Accept an invitation by token (any logged-in user)
//	@Tags		invitations
//	@Accept		json
//	@Produce	json
//	@Param		body	body		tokenReq	true	"Invitation token"
//	@Success	200		{object}	memberResp
//	@Router		/api/v1/invitations/accept [post]
func (d Deps) handleAcceptInvitation(c *gin.Context) {
	user := c.MustGet(ctxUser).(*domain.User)
	var req tokenReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	inv := domain.Invitation{}
	if err := d.db(c).First(&inv, "token_hash = ?", auth.HashToken(req.Token)).Error; err != nil {
		fail(c, http.StatusBadRequest, "invalid invitation token")
		return
	}
	if inv.AcceptedAt != nil || timeNow().After(inv.ExpiresAt) {
		fail(c, http.StatusBadRequest, "invitation expired or already used")
		return
	}
	now := timeNow()
	m := domain.Membership{OrgID: inv.OrgID, UserID: user.ID, Role: inv.Role}
	err := d.db(c).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&inv).Update("accepted_at", &now).Error; err != nil {
			return err
		}
		// Idempotent accept: existing members keep their role.
		res := tx.Where(m).FirstOrCreate(&m)
		return res.Error
	})
	if err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusOK, memberResp{UserID: user.ID, Role: m.Role})
}

type createAPITokenReq struct {
	Name string `json:"name" binding:"required"`
}

type apiTokenCreated struct {
	domain.APIToken
	Token string `json:"token"` // shown exactly once
}

// handleCreateAPIToken godoc
//
//	@Summary	Mint an org API token (owner/admin); plaintext shown once
//	@Tags		api-tokens
//	@Accept		json
//	@Produce	json
//	@Success	201	{object}	apiTokenCreated
//	@Router		/api/v1/orgs/{slug}/api-tokens [post]
func (d Deps) handleCreateAPIToken(c *gin.Context) {
	ctx := orgOf(c)
	var req createAPITokenReq
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	raw, err := auth.RandomToken(32)
	if err != nil {
		failDB(c, err)
		return
	}
	tok := domain.APIToken{
		UserID: ctx.User.ID,
		OrgID:  ctx.Org.ID,
		Name:   req.Name,
		Prefix: raw[:8],
		Scopes: []string{"all"},
	}
	tok.TokenHash = auth.HashToken(raw)
	if err := d.db(c).Create(&tok).Error; err != nil {
		failDB(c, err)
		return
	}
	c.JSON(http.StatusCreated, apiTokenCreated{APIToken: tok, Token: raw})
}

// handleListAPITokens godoc
//
//	@Summary	List org API tokens (hashes never returned)
//	@Tags		api-tokens
//	@Produce	json
//	@Success	200	{array}	domain.APIToken
//	@Router		/api/v1/orgs/{slug}/api-tokens [get]
func (d Deps) handleListAPITokens(c *gin.Context) {
	ctx := orgOf(c)
	toks := []domain.APIToken{}
	d.db(c).Where("org_id = ?", ctx.Org.ID).Find(&toks)
	c.JSON(http.StatusOK, toks)
}

// handleRevokeAPIToken godoc
//
//	@Summary	Revoke an org API token
//	@Tags		api-tokens
//	@Success	200	{object}	map[string]string
//	@Router		/api/v1/orgs/{slug}/api-tokens/{id} [delete]
func (d Deps) handleRevokeAPIToken(c *gin.Context) {
	ctx := orgOf(c)
	tokID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid token id")
		return
	}
	res := d.db(c).Model(&domain.APIToken{}).
		Where("id = ? AND org_id = ? AND revoked_at IS NULL", tokID, ctx.Org.ID).
		Update("revoked_at", timeNow())
	if res.Error != nil {
		failDB(c, res.Error)
		return
	}
	if res.RowsAffected == 0 {
		fail(c, http.StatusNotFound, "token not found or already revoked")
		return
	}
	c.JSON(http.StatusOK, gin.H{"revoked": true})
}
