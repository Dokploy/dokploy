package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type ContainerStats struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Image     string  `json:"image"`
	Service   string  `json:"service,omitempty"`
	Project   string  `json:"project,omitempty"`
	State     string  `json:"state"`
	Health    string  `json:"health,omitempty"`
	CPU       float64 `json:"cpu"`
	MemUsed   uint64  `json:"memUsed"`
	MemLimit  uint64  `json:"memLimit"`
	NetRx     uint64  `json:"netRx"`
	NetTx     uint64  `json:"netTx"`
	DiskRead  uint64  `json:"diskRead"`
	DiskWrite uint64  `json:"diskWrite"`
}

type dockerContainer struct {
	ID     string            `json:"Id"`
	Names  []string          `json:"Names"`
	Image  string            `json:"Image"`
	State  string            `json:"State"`
	Status string            `json:"Status"`
	Labels map[string]string `json:"Labels"`
}

type dockerStats struct {
	CPUStats struct {
		CPUUsage struct {
			TotalUsage uint64 `json:"total_usage"`
		} `json:"cpu_usage"`
		SystemUsage uint64 `json:"system_cpu_usage"`
		OnlineCPUs  uint64 `json:"online_cpus"`
	} `json:"cpu_stats"`
	MemoryStats struct {
		Usage uint64            `json:"usage"`
		Limit uint64            `json:"limit"`
		Stats map[string]uint64 `json:"stats"`
	} `json:"memory_stats"`
	Networks map[string]struct {
		RxBytes uint64 `json:"rx_bytes"`
		TxBytes uint64 `json:"tx_bytes"`
	} `json:"networks"`
	BlkioStats struct {
		IoServiceBytesRecursive []struct {
			Op    string `json:"op"`
			Value uint64 `json:"value"`
		} `json:"io_service_bytes_recursive"`
	} `json:"blkio_stats"`
}

type containerSample struct {
	at        time.Time
	cpu       uint64
	system    uint64
	netRx     uint64
	netTx     uint64
	diskRead  uint64
	diskWrite uint64
}

const maxConcurrentStats = 8

type DockerCollector struct {
	client *http.Client
	mu     sync.Mutex
	prev   map[string]containerSample
}

func NewDockerCollector(socket string) *DockerCollector {
	return &DockerCollector{
		client: &http.Client{
			Timeout: 15 * time.Second,
			Transport: &http.Transport{
				DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
					var d net.Dialer
					return d.DialContext(ctx, "unix", socket)
				},
				MaxIdleConnsPerHost: maxConcurrentStats,
			},
		},
		prev: map[string]containerSample{},
	}
}

func (d *DockerCollector) Collect(ctx context.Context) ([]ContainerStats, error) {
	var containers []dockerContainer
	if err := d.get(ctx, "/containers/json", &containers); err != nil {
		return nil, fmt.Errorf("list containers: %w", err)
	}

	results := make([]ContainerStats, len(containers))
	seen := make(map[string]bool, len(containers))
	sem := make(chan struct{}, maxConcurrentStats)
	var wg sync.WaitGroup

	for i, ctr := range containers {
		seen[ctr.ID] = true
		results[i] = ContainerStats{
			ID:      ctr.ID[:min(12, len(ctr.ID))],
			Name:    containerName(ctr.Names),
			Image:   ctr.Image,
			Service: ctr.Labels["com.docker.swarm.service.name"],
			Project: ctr.Labels["com.docker.compose.project"],
			State:   ctr.State,
			Health:  healthFromStatus(ctr.Status),
		}

		wg.Add(1)
		go func(out *ContainerStats, id string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			d.fillStats(ctx, out, id)
		}(&results[i], ctr.ID)
	}
	wg.Wait()

	d.mu.Lock()
	for id := range d.prev {
		if !seen[id] {
			delete(d.prev, id)
		}
	}
	d.mu.Unlock()

	return results, nil
}

func (d *DockerCollector) fillStats(ctx context.Context, out *ContainerStats, id string) {
	var s dockerStats
	if err := d.get(ctx, "/containers/"+id+"/stats?stream=false&one-shot=true", &s); err != nil {
		return
	}

	cur := containerSample{
		at:     time.Now(),
		cpu:    s.CPUStats.CPUUsage.TotalUsage,
		system: s.CPUStats.SystemUsage,
	}
	for _, n := range s.Networks {
		cur.netRx += n.RxBytes
		cur.netTx += n.TxBytes
	}
	for _, entry := range s.BlkioStats.IoServiceBytesRecursive {
		switch strings.ToLower(entry.Op) {
		case "read":
			cur.diskRead += entry.Value
		case "write":
			cur.diskWrite += entry.Value
		}
	}

	cache := s.MemoryStats.Stats["inactive_file"]
	if v, ok := s.MemoryStats.Stats["total_inactive_file"]; ok {
		cache = v
	}
	out.MemUsed = sub(s.MemoryStats.Usage, cache)
	out.MemLimit = s.MemoryStats.Limit

	d.mu.Lock()
	prev, ok := d.prev[id]
	d.prev[id] = cur
	d.mu.Unlock()
	if !ok {
		return
	}

	if system := sub(cur.system, prev.system); system > 0 {
		cpus := s.CPUStats.OnlineCPUs
		if cpus == 0 {
			cpus = 1
		}
		out.CPU = round2(float64(sub(cur.cpu, prev.cpu)) / float64(system) * float64(cpus) * 100)
	}

	if elapsed := cur.at.Sub(prev.at).Seconds(); elapsed > 0 {
		out.NetRx = rate(cur.netRx, prev.netRx, elapsed)
		out.NetTx = rate(cur.netTx, prev.netTx, elapsed)
		out.DiskRead = rate(cur.diskRead, prev.diskRead, elapsed)
		out.DiskWrite = rate(cur.diskWrite, prev.diskWrite, elapsed)
	}
}

func (d *DockerCollector) OS(ctx context.Context) string {
	var info struct{ OperatingSystem string }
	if err := d.get(ctx, "/info", &info); err != nil {
		log.Printf("docker: %v", err)
	}
	return info.OperatingSystem
}

func (d *DockerCollector) get(ctx context.Context, path string, v any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://docker"+path, nil)
	if err != nil {
		return err
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("docker %s: %s", path, resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(v)
}

func containerName(names []string) string {
	if len(names) == 0 {
		return ""
	}
	return strings.TrimPrefix(names[0], "/")
}

func healthFromStatus(status string) string {
	switch {
	case strings.Contains(status, "(unhealthy)"):
		return "unhealthy"
	case strings.Contains(status, "(healthy)"):
		return "healthy"
	case strings.Contains(status, "(health: starting)"):
		return "starting"
	}
	return ""
}
