package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os/signal"
	"syscall"
	"time"
)

type Payload struct {
	Timestamp  int64            `json:"timestamp"`
	Info       HostInfo         `json:"info"`
	Host       HostStats        `json:"host"`
	Containers []ContainerStats `json:"containers"`
}

const maxPending = 30

const firstReport = 5 * time.Second

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	host := NewHostCollector(cfg)
	docker := NewDockerCollector(cfg.DockerSocket)
	client := &http.Client{Timeout: 10 * time.Second}
	if cfg.Socket != "" {
		client.Transport = &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var d net.Dialer
				return d.DialContext(ctx, "unix", cfg.Socket)
			},
		}
	}

	host.info.OS = docker.OS(ctx)
	host.Collect()
	if _, err := docker.Collect(ctx); err != nil {
		log.Printf("docker: %v", err)
	}

	log.Printf("dokploy agent started, sending to %s every %s", cfg.URL, cfg.Interval)

	var pending []Payload
	timer := time.NewTimer(firstReport)
	defer timer.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		timer.Reset(cfg.Interval)

		payload := Payload{
			Timestamp: time.Now().UnixMilli(),
			Info:      host.Info(),
			Host:      host.Collect(),
		}
		containers, err := docker.Collect(ctx)
		if err != nil {
			log.Printf("docker: %v", err)
		}
		payload.Containers = containers

		pending = append(pending, payload)
		if len(pending) > maxPending {
			pending = pending[len(pending)-maxPending:]
		}

		for len(pending) > 0 {
			if err := send(ctx, client, cfg, pending[0]); err != nil {
				log.Printf("send: %v (%d pending)", err, len(pending))
				break
			}
			pending = pending[1:]
		}
	}
}

func send(ctx context.Context, client *http.Client, cfg *Config, payload Payload) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.URL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	for name, values := range cfg.Headers {
		for _, v := range values {
			req.Header.Add(name, v)
		}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+cfg.Token)

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("panel responded %s", resp.Status)
	}
	return nil
}
