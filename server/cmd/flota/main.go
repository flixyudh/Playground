// FLOTA server entry point.
//
// @title FLOTA API
// @version 1.0
// @description Control plane for Re.Pack pure-runtime Module Federation:
// @description multi-tenant orgs, release lifecycle, device resolve, analytics.
// @BasePath /
// @securityDefinitions.cookie flota_session
// @in cookie
// @name flota_access
// @securityDefinitions.apikey DeviceKey
// @in header
// @name X-FloTA-App-Key
package main

import (
	"log"
	"os"

	"flota/server/internal/api"
	"flota/server/internal/domain"
	"flota/server/internal/mailer"
	"flota/server/internal/storage"
)

func main() {
	databaseURL := envOr("FLOTA_DATABASE_URL", "postgres://flota:flota@localhost:5432/flota?sslmode=disable")
	migrationsDir := envOr("FLOTA_MIGRATIONS_DIR", "server/migrations")
	addr := envOr("FLOTA_ADDR", ":8080")

	if err := domain.Migrate(databaseURL, migrationsDir); err != nil {
		log.Fatalf("migrate: %v", err)
	}
	db, err := domain.Open(databaseURL)
	if err != nil {
		log.Fatalf("db: %v", err)
	}

	store := storage.New(storage.Config{
		Endpoint:  envOr("FLOTA_S3_ENDPOINT", "http://localhost:9000"),
		AccessKey: envOr("FLOTA_S3_ACCESS_KEY", "flota-dev"),
		SecretKey: envOr("FLOTA_S3_SECRET_KEY", "flota-dev-secret"),
		Bucket:    envOr("FLOTA_S3_BUCKET", "flota"),
	})

	m := mailer.New(os.Stdout, mailer.FromEnv())

	deps := api.Deps{
		DB:     db,
		Mailer: m,
		Store:  store,
		Cfg:    api.FromEnv(),
	}

	r := api.New(deps)
	log.Printf("FLOTA API listening on %s", addr)
	if err := r.Run(addr); err != nil {
		log.Fatalf("serve: %v", err)
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
