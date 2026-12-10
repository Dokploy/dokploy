package config

import (
	"fmt"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	Host         string
	Port         string
	NodeUpstream *url.URL
	DatabaseURL  string
	IsCloud      bool
}

func Load() (Config, error) {
	upstream, err := url.Parse(getenv("DOKPLOY_NODE_UPSTREAM", "http://127.0.0.1:3001"))
	if err != nil {
		return Config{}, fmt.Errorf("DOKPLOY_NODE_UPSTREAM: %w", err)
	}
	dbURL, err := databaseURL()
	if err != nil {
		return Config{}, err
	}
	return Config{
		Host:         getenv("HOST", "0.0.0.0"),
		Port:         getenv("PORT", "3000"),
		NodeUpstream: upstream,
		DatabaseURL:  dbURL,
		IsCloud:      os.Getenv("IS_CLOUD") == "true",
	}, nil
}

// Same resolution order as packages/server/src/db/constants.ts, so both servers hit the same database.
func databaseURL() (string, error) {
	if v := os.Getenv("DATABASE_URL"); v != "" {
		return v, nil
	}
	if file := os.Getenv("POSTGRES_PASSWORD_FILE"); file != "" {
		raw, err := os.ReadFile(file)
		if err != nil {
			return "", fmt.Errorf("cannot read secret at %s: %w", file, err)
		}
		u := url.URL{
			Scheme: "postgres",
			User:   url.UserPassword(getenv("POSTGRES_USER", "dokploy"), strings.TrimSpace(string(raw))),
			Host:   getenv("POSTGRES_HOST", "dokploy-postgres") + ":" + getenv("POSTGRES_PORT", "5432"),
			Path:   "/" + getenv("POSTGRES_DB", "dokploy"),
		}
		return u.String(), nil
	}
	if os.Getenv("NODE_ENV") == "production" {
		return "postgres://dokploy:amukds4wi9001583845717ad2@dokploy-postgres:5432/dokploy", nil
	}
	return "postgres://dokploy:amukds4wi9001583845717ad2@localhost:5432/dokploy", nil
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
