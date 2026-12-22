package main

import (
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	URL          string
	Socket       string
	Token        string
	Interval     time.Duration
	Headers      http.Header
	ProcPath     string
	SysPath      string
	DiskPath     string
	OSRelease    string
	DockerSocket string
}

func loadConfig() (*Config, error) {
	cfg := &Config{
		URL:          os.Getenv("DOKPLOY_URL"),
		Token:        os.Getenv("TOKEN"),
		Interval:     60 * time.Second,
		ProcPath:     envOr("HOST_PROC", "/proc"),
		SysPath:      envOr("HOST_SYS", "/sys"),
		DiskPath:     envOr("DISK_PATH", "/"),
		OSRelease:    envOr("OS_RELEASE", "/etc/os-release"),
		DockerSocket: envOr("DOCKER_SOCKET", "/var/run/docker.sock"),
	}

	if cfg.URL == "" || cfg.Token == "" {
		return nil, errors.New("DOKPLOY_URL and TOKEN are required")
	}

	if socket, ok := strings.CutPrefix(cfg.URL, "unix://"); ok {
		cfg.Socket = socket
		cfg.URL = "http://dokploy/api/agent/metrics"
	}

	if v := os.Getenv("INTERVAL"); v != "" {
		seconds, err := strconv.Atoi(v)
		if err != nil || seconds < 1 {
			return nil, fmt.Errorf("invalid INTERVAL %q: must be a number of seconds", v)
		}
		cfg.Interval = time.Duration(seconds) * time.Second
	}

	headers, err := parseHeaders(os.Getenv("HEADERS"))
	if err != nil {
		return nil, err
	}
	cfg.Headers = headers

	return cfg, nil
}

func parseHeaders(raw string) (http.Header, error) {
	headers := http.Header{}
	if strings.TrimSpace(raw) == "" {
		return headers, nil
	}
	for _, entry := range strings.Split(raw, ",") {
		name, value, ok := strings.Cut(entry, ":")
		name = strings.TrimSpace(name)
		if !ok || name == "" {
			return nil, fmt.Errorf("invalid HEADERS entry %q: expected 'Name: value'", strings.TrimSpace(entry))
		}
		headers.Add(name, strings.TrimSpace(value))
	}
	return headers, nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
