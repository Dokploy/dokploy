package main

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type HostInfo struct {
	Hostname string `json:"hostname"`
	OS       string `json:"os"`
	Kernel   string `json:"kernel"`
	Arch     string `json:"arch"`
	CPUModel string `json:"cpuModel"`
	CPUCores int    `json:"cpuCores"`
}

type HostStats struct {
	CPU       float64    `json:"cpu"`
	Load      [3]float64 `json:"load"`
	MemUsed   uint64     `json:"memUsed"`
	MemTotal  uint64     `json:"memTotal"`
	SwapUsed  uint64     `json:"swapUsed"`
	SwapTotal uint64     `json:"swapTotal"`
	DiskUsed  uint64     `json:"diskUsed"`
	DiskTotal uint64     `json:"diskTotal"`
	DiskRead  uint64     `json:"diskRead"`
	DiskWrite uint64     `json:"diskWrite"`
	NetRx     uint64     `json:"netRx"`
	NetTx     uint64     `json:"netTx"`
	Uptime    uint64     `json:"uptime"`
}

type cpuTimes struct {
	total uint64
	idle  uint64
}

type ioCounters struct {
	a uint64
	b uint64
}

type HostCollector struct {
	cfg     *Config
	info    HostInfo
	prevAt  time.Time
	prevCPU cpuTimes
	prevNet ioCounters
	prevIO  ioCounters
}

func NewHostCollector(cfg *Config) *HostCollector {
	c := &HostCollector{cfg: cfg}
	c.info = c.readInfo()
	return c
}

func (c *HostCollector) Info() HostInfo {
	return c.info
}

func (c *HostCollector) Collect() HostStats {
	now := time.Now()
	elapsed := now.Sub(c.prevAt).Seconds()
	first := c.prevAt.IsZero()

	var s HostStats

	cpu := c.readCPU()
	if !first {
		total := sub(cpu.total, c.prevCPU.total)
		idle := sub(cpu.idle, c.prevCPU.idle)
		if total > 0 {
			s.CPU = round2(float64(total-min(idle, total)) / float64(total) * 100)
		}
	}
	c.prevCPU = cpu

	net := c.readNet()
	io := c.readDiskIO()
	if !first && elapsed > 0 {
		s.NetRx = rate(net.a, c.prevNet.a, elapsed)
		s.NetTx = rate(net.b, c.prevNet.b, elapsed)
		s.DiskRead = rate(io.a, c.prevIO.a, elapsed)
		s.DiskWrite = rate(io.b, c.prevIO.b, elapsed)
	}
	c.prevNet = net
	c.prevIO = io
	c.prevAt = now

	mem := c.readMeminfo()
	s.MemTotal = mem["MemTotal"]
	s.MemUsed = sub(mem["MemTotal"], mem["MemAvailable"])
	var current, cache, limit uint64
	cgroup := filepath.Join(c.cfg.SysPath, "fs/cgroup")
	if _, err := fmt.Sscan(readFile(filepath.Join(cgroup, "memory.current")), &current); err == nil {
		for line := range strings.Lines(readFile(filepath.Join(cgroup, "memory.stat"))) {
			fmt.Sscanf(line, "file %d", &cache)
		}
		s.MemUsed = sub(current, cache)
		if _, err := fmt.Sscan(readFile(filepath.Join(cgroup, "memory.max")), &limit); err == nil {
			s.MemTotal = min(s.MemTotal, limit)
		}
	}
	s.SwapTotal = mem["SwapTotal"]
	s.SwapUsed = sub(mem["SwapTotal"], mem["SwapFree"])

	var fs syscall.Statfs_t
	if err := syscall.Statfs(c.cfg.DiskPath, &fs); err == nil {
		bsize := uint64(fs.Bsize)
		s.DiskTotal = uint64(fs.Blocks) * bsize
		s.DiskUsed = sub(uint64(fs.Blocks), uint64(fs.Bfree)) * bsize
	}

	if fields := readFields(c.proc("loadavg")); len(fields) >= 3 {
		for i := range 3 {
			s.Load[i], _ = strconv.ParseFloat(fields[i], 64)
		}
	}

	var btime, initStart int64
	for line := range strings.Lines(readFile(c.proc("stat"))) {
		fmt.Sscanf(line, "btime %d", &btime)
	}
	stat := readFile(c.proc("1/stat"))
	if fields := strings.Fields(stat[strings.LastIndex(stat, ")")+1:]); len(fields) > 19 {
		fmt.Sscan(fields[19], &initStart)
	}
	if btime > 0 {
		s.Uptime = uint64(max(time.Now().Unix()-btime-initStart/100, 0))
	}

	return s
}

func (c *HostCollector) readCPU() cpuTimes {
	f, err := os.Open(c.proc("stat"))
	if err != nil {
		return cpuTimes{}
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	if !scanner.Scan() {
		return cpuTimes{}
	}
	fields := strings.Fields(scanner.Text())
	if len(fields) < 5 || fields[0] != "cpu" {
		return cpuTimes{}
	}

	var t cpuTimes
	for i, field := range fields[1:min(len(fields), 9)] {
		v, _ := strconv.ParseUint(field, 10, 64)
		t.total += v
		if i == 3 || i == 4 {
			t.idle += v
		}
	}
	return t
}

func (c *HostCollector) readMeminfo() map[string]uint64 {
	values := map[string]uint64{}
	f, err := os.Open(c.proc("meminfo"))
	if err != nil {
		return values
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		key, rest, ok := strings.Cut(scanner.Text(), ":")
		if !ok {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) == 0 {
			continue
		}
		v, _ := strconv.ParseUint(fields[0], 10, 64)
		values[key] = v * 1024
	}
	return values
}

func (c *HostCollector) readNet() ioCounters {
	var counters ioCounters
	f, err := os.Open(c.proc("net/dev"))
	if err != nil {
		return counters
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		name, rest, ok := strings.Cut(scanner.Text(), ":")
		if !ok {
			continue
		}
		name = strings.TrimSpace(name)
		if isVirtualInterface(name) {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) < 9 {
			continue
		}
		rx, _ := strconv.ParseUint(fields[0], 10, 64)
		tx, _ := strconv.ParseUint(fields[8], 10, 64)
		counters.a += rx
		counters.b += tx
	}
	return counters
}

func isVirtualInterface(name string) bool {
	if name == "lo" {
		return true
	}
	for _, prefix := range []string{"veth", "docker", "br-", "vxlan", "virbr", "cni", "flannel", "cali", "tun", "tap"} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

func (c *HostCollector) readDiskIO() ioCounters {
	var counters ioCounters
	f, err := os.Open(c.proc("diskstats"))
	if err != nil {
		return counters
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 10 {
			continue
		}
		if _, err := os.Stat(filepath.Join(c.cfg.SysPath, "block", fields[2], "device")); err != nil {
			continue
		}
		read, _ := strconv.ParseUint(fields[5], 10, 64)
		written, _ := strconv.ParseUint(fields[9], 10, 64)
		counters.a += read * 512
		counters.b += written * 512
	}
	return counters
}

func (c *HostCollector) readInfo() HostInfo {
	info := HostInfo{Arch: runtime.GOARCH}
	info.Hostname, _ = os.Hostname()
	info.Kernel = strings.TrimSpace(readFile(c.proc("sys/kernel/osrelease")))

	for _, line := range strings.Split(readFile(c.cfg.OSRelease), "\n") {
		if v, ok := strings.CutPrefix(line, "PRETTY_NAME="); ok {
			info.OS = strings.Trim(v, `"`)
		}
	}

	for _, line := range strings.Split(readFile(c.proc("cpuinfo")), "\n") {
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		if key == "processor" {
			info.CPUCores++
		}
		if info.CPUModel == "" && (key == "model name" || key == "Model" || key == "cpu model") {
			info.CPUModel = strings.TrimSpace(value)
		}
	}
	if info.CPUCores == 0 {
		info.CPUCores = runtime.NumCPU()
	}
	return info
}

func (c *HostCollector) proc(name string) string {
	return filepath.Join(c.cfg.ProcPath, name)
}

func readFile(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(b)
}

func readFields(path string) []string {
	return strings.Fields(readFile(path))
}

func sub(a, b uint64) uint64 {
	if a < b {
		return 0
	}
	return a - b
}

func rate(current, previous uint64, seconds float64) uint64 {
	return uint64(float64(sub(current, previous)) / seconds)
}

func round2(v float64) float64 {
	return float64(int64(v*100+0.5)) / 100
}
