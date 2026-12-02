package domain

import (
	"fmt"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	migrate "github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/postgres"
	_ "github.com/golang-migrate/migrate/v4/source/file"
)

// Open connects GORM to the FLOTA Postgres database.
func Open(dsn string) (*gorm.DB, error) {
	// TranslateError makes driver errors surface as gorm.ErrDuplicatedKey
	// etc. — the handlers' 409 branches depend on it.
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{TranslateError: true})
	if err != nil {
		return nil, fmt.Errorf("open postgres: %w", err)
	}
	return db, nil
}

// Migrate applies versioned SQL migrations with golang-migrate. DDL is never
// left to GORM auto-migration.
func Migrate(databaseURL, migrationsDir string) error {
	m, err := migrate.New("file://"+migrationsDir, databaseURL)
	if err != nil {
		return fmt.Errorf("migrate init: %w", err)
	}
	defer m.Close()
	if err := m.Up(); err != nil && err != migrate.ErrNoChange {
		return fmt.Errorf("migrate up: %w", err)
	}
	return nil
}
