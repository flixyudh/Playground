package api

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"flota/server/internal/analytics"
	"flota/server/internal/domain"
)

var validMetrics = map[string]bool{
	domain.EventOpen: true, domain.EventDownload: true,
	domain.EventInstall: true, domain.EventRollback: true,
	domain.EventResolveMiss: true,
}

// handleAppAnalytics godoc
//
//	@Summary	Query aggregated analytics for an app
//	@Param		metric	query	string	false	"open|download|install|rollback|resolve_miss (default open)"
//	@Param		from	query	string	false	"RFC3339 start (default now-7d)"
//	@Param		to		query	string	false	"RFC3339 end (default now)"
//	@Param		groupBy	query	string	false	"hour|day (default day)"
//	@Param		by		query	string	false	"release|platform|version (default platform)"
//	@Param		channel	query	string	false	"Restrict to events attributed to releases on this channel"
//	@Tags		analytics
//	@Produce	json
//	@Success	200	{array}	analytics.AggRow
//	@Router		/api/v1/orgs/{slug}/apps/{app}/analytics [get]
func (d Deps) handleAppAnalytics(c *gin.Context) {
	ctx := orgOf(c)
	app, ok := d.appOf(c, ctx.Org)
	if !ok {
		return
	}
	metric := orDefaultQuery(c, "metric", domain.EventOpen)
	if !validMetrics[metric] {
		fail(c, http.StatusBadRequest, "unknown metric "+metric)
		return
	}
	to := time.Now().UTC()
	from := to.Add(-7 * 24 * time.Hour)
	if raw := c.Query("from"); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			fail(c, http.StatusBadRequest, "from must be RFC3339")
			return
		}
		from = parsed
	}
	if raw := c.Query("to"); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			fail(c, http.StatusBadRequest, "to must be RFC3339")
			return
		}
		to = parsed
	}
	bucket := orDefaultQuery(c, "groupBy", "day")
	by := orDefaultQuery(c, "by", "platform")
	if !analytics.ValidBucket(bucket) {
		fail(c, http.StatusBadRequest, "groupBy must be hour or day")
		return
	}
	if !analytics.ValidGroupBy(by) {
		fail(c, http.StatusBadRequest, "by must be release, platform, or version")
		return
	}
	rows, err := analytics.Aggregate(d.db(c), app.ID, metric, bucket, by, c.Query("channel"), from, to)
	if err != nil {
		fail(c, http.StatusInternalServerError, "query failed")
		return
	}
	c.JSON(http.StatusOK, rows)
}
