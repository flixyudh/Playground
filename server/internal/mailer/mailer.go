// Package mailer sends transactional email (verification, invitations,
// password resets). The default transport logs the email so every flow is
// testable without an SMTP provider; SMTP activates purely from env config.
package mailer

import (
	"fmt"
	"io"
	"net/smtp"
	"os"
	"strings"
)

// Mailer is the single seam email goes through.
type Mailer interface {
	Send(to, subject, body string) error
}

// Log writes the email to w (server logs by default). Verification, invite
// and reset links are visible in logs in dev.
type Log struct {
	W io.Writer
}

func (l Log) Send(to, subject, body string) error {
	fmt.Fprintf(l.W, "[mailer:log] to=%s subject=%q\n%s\n", to, subject, body)
	return nil
}

// SMTPConfig activates the SMTP transport when set via env.
type SMTPConfig struct {
	Host     string // FLOTA_SMTP_HOST
	Port     string // FLOTA_SMTP_PORT
	Username string // FLOTA_SMTP_USER
	Password string // FLOTA_SMTP_PASSWORD
	From     string // FLOTA_SMTP_FROM
}

// FromEnv reads SMTP settings; empty Host means "use the log transport".
func FromEnv() SMTPConfig {
	return SMTPConfig{
		Host:     os.Getenv("FLOTA_SMTP_HOST"),
		Port:     orDefault(os.Getenv("FLOTA_SMTP_PORT"), "587"),
		Username: os.Getenv("FLOTA_SMTP_USER"),
		Password: os.Getenv("FLOTA_SMTP_PASSWORD"),
		From:     os.Getenv("FLOTA_SMTP_FROM"),
	}
}

func orDefault(v, def string) string {
	if v == "" {
		return def
	}
	return v
}

// SMTP sends real mail over net/smtp (plain auth, no implicit TLS for v1).
type SMTP struct {
	Cfg SMTPConfig
}

func (s SMTP) Send(to, subject, body string) error {
	addr := s.Cfg.Host + ":" + s.Cfg.Port
	msg := strings.Join([]string{
		"From: " + s.Cfg.From,
		"To: " + to,
		"Subject: " + subject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"",
		body,
	}, "\r\n")
	var auth smtp.Auth
	if s.Cfg.Username != "" {
		auth = smtp.PlainAuth("", s.Cfg.Username, s.Cfg.Password, s.Cfg.Host)
	}
	return smtp.SendMail(addr, auth, s.Cfg.From, []string{to}, []byte(msg))
}

// New picks the transport: SMTP when configured, log otherwise.
func New(w io.Writer, cfg SMTPConfig) Mailer {
	if cfg.Host != "" {
		return SMTP{Cfg: cfg}
	}
	return Log{W: w}
}
