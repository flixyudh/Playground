// Package mailer sends transactional email (verification, invitations,
// password resets). The default transport logs the email so every flow is
// testable without an SMTP provider; SMTP activates purely from env config.
package mailer

import (
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"net"
	"net/smtp"
	"os"
	"strings"
)

// Mailer is the single seam email goes through.
type Mailer interface {
	Send(ctx context.Context, to, subject, body string) error
}

// Log writes the email to w (server logs by default). Verification, invite
// and reset links are visible in logs in dev.
type Log struct {
	W io.Writer
}

// Send writes the email to the log writer; no real delivery. It never fails.
func (l Log) Send(_ context.Context, to, subject, body string) error {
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

// Send delivers the email over SMTP using the configured host and credentials.
// The dial honors ctx for cancellation; the send sequence mirrors
// smtp.SendMail (STARTTLS and AUTH when the server advertises them), which
// has no context-aware variant.
func (s SMTP) Send(ctx context.Context, to, subject, body string) error {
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
	return sendMail(ctx, addr, auth, s.Cfg.From, []string{to}, []byte(msg))
}

// sendMail is smtp.SendMail with a context-dialed connection.
func sendMail(ctx context.Context, addr string, a smtp.Auth, from string, to []string, msg []byte) error {
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	client, err := smtp.NewClient(conn, addr)
	if err != nil {
		conn.Close()
		return err
	}
	defer client.Close()
	if err := client.Hello("localhost"); err != nil {
		return err
	}
	if ok, _ := client.Extension("STARTTLS"); ok {
		host, _, _ := net.SplitHostPort(addr)
		if err := client.StartTLS(&tls.Config{ServerName: host}); err != nil {
			return err
		}
	}
	if a != nil {
		if ok, _ := client.Extension("AUTH"); ok {
			if err := client.Auth(a); err != nil {
				return err
			}
		}
	}
	if err := client.Mail(from); err != nil {
		return err
	}
	for _, rcpt := range to {
		if err := client.Rcpt(rcpt); err != nil {
			return err
		}
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(msg); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return client.Quit()
}

// New picks the transport: SMTP when configured, log otherwise.
func New(w io.Writer, cfg SMTPConfig) Mailer {
	if cfg.Host != "" {
		return SMTP{Cfg: cfg}
	}
	return Log{W: w}
}
