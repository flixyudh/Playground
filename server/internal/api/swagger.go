// Swagger wiring for the FLOTA API.
package api

import (
	"github.com/gin-gonic/gin"
	swaggerFiles "github.com/swaggo/files"
	ginSwagger "github.com/swaggo/gin-swagger"
)

// ginSwaggerWrap serves the generated OpenAPI UI at /swagger/index.html.
func ginSwaggerWrap() gin.HandlerFunc {
	return ginSwagger.WrapHandler(swaggerFiles.Handler, ginSwagger.URL("/swagger/doc.json"))
}
