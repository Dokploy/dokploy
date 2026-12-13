import { promises } from "node:fs";
import { cpus } from "node:os";
import { OSUtils } from "node-os-utils";
import { paths } from "../constants";
import { parseIoToMb } from "./units";

export interface StatsEntry {
	value: unknown;
	time: Date;
}

export interface Container {
	BlockIO: string;
	CPUPerc: string;
	Container: string;
	ID: string;
	MemPerc: string;
	MemUsage: string;
	Name: string;
	NetIO: string;
}
// Disk usage shells out and barely changes between live samples.
const DISK_SAMPLE_INTERVAL_MS = 60_000;
let lastDiskSampleAt = 0;

export const recordAdvancedStats = async (
	stats: Container,
	appName: string,
) => {
	const cpu = await updateStatsFile(appName, "cpu", stats.CPUPerc);
	const memory = await updateStatsFile(appName, "memory", {
		used: stats.MemUsage.split(" ")[0],
		total: stats.MemUsage.split(" ")[2],
	});

	const block = await updateStatsFile(appName, "block", {
		readMb: parseIoToMb(stats.BlockIO.split(" ")[0]),
		writeMb: parseIoToMb(stats.BlockIO.split(" ")[2]),
	});

	const network = await updateStatsFile(appName, "network", {
		inputMb: parseIoToMb(stats.NetIO.split(" ")[0]),
		outputMb: parseIoToMb(stats.NetIO.split(" ")[2]),
	});

	let disk: StatsEntry | null = null;

	if (
		appName === "dokploy" &&
		Date.now() - lastDiskSampleAt < DISK_SAMPLE_INTERVAL_MS
	) {
		disk = await readLastValueStatsFile(appName, "disk");
	} else if (appName === "dokploy") {
		lastDiskSampleAt = Date.now();
		const osutils = new OSUtils();
		const diskResult = await osutils.disk.usageByMountPoint("/");

		if (diskResult.success && diskResult.data) {
			const diskData = diskResult.data;
			const diskUsage = diskData.used.toGB().toFixed(2);
			const diskTotal = diskData.total.toGB().toFixed(2);
			const diskUsedPercentage = diskData.usagePercentage;
			const diskFree = diskData.available.toGB().toFixed(2);

			disk = await updateStatsFile(appName, "disk", {
				diskTotal: +diskTotal,
				diskUsedPercentage: +diskUsedPercentage,
				diskUsage: +diskUsage,
				diskFree: +diskFree,
			});
		} else {
			disk = await readLastValueStatsFile(appName, "disk");
		}
	}

	return { cpu, memory, disk, network, block };
};

// Filter out virtual devices (loop, ram, sr, etc.) - only include real disk devices
const NON_PHYSICAL_DEVICE_PATTERNS = [
	/^(loop|ram|zram)/,
	/^(sr|fd)\d+$/,
	// Partitions and md/dm devices repeat I/O already counted on the underlying disk.
	/^(sd|hd|vd|xvd)[a-z]+\d+$/,
	/^(nvme\d+n\d+|mmcblk\d+)p\d+$/,
	/^(md|dm-)/,
];

export const isPhysicalDisk = (device: string) =>
	!NON_PHYSICAL_DEVICE_PATTERNS.some((pattern) => pattern.test(device));

const readCpuTimes = () => {
	let idle = 0;
	let total = 0;
	for (const { times } of cpus()) {
		idle += times.idle;
		total += times.user + times.nice + times.sys + times.idle + times.irq;
	}
	return { idle, total };
};

// Measured since the previous tick: a short sample window turns sub-second bursts into 100% spikes.
let previousCpuTimes = readCpuTimes();

const getCpuUsage = () => {
	const current = readCpuTimes();
	const idle = current.idle - previousCpuTimes.idle;
	const total = current.total - previousCpuTimes.total;
	previousCpuTimes = current;
	return total > 0 ? ((total - idle) / total) * 100 : 0;
};

/**
 * Get host system statistics using node-os-utils
 * This is used when monitoring "dokploy" to show host stats instead of container stats
 */
export const getHostSystemStats = async (): Promise<Container> => {
	const osutils = new OSUtils({
		disk: {
			includeStats: true, // Enable disk I/O statistics
		},
	});

	const cpuUsage = getCpuUsage();

	// Get memory info
	const memResult = await osutils.memory.info();
	let memUsedGB = 0;
	let memTotalGB = 0;
	let memUsedPercent = 0;
	if (memResult.success) {
		memTotalGB = memResult.data.total.toGB();
		memUsedGB = memResult.data.used.toGB();
		memUsedPercent = memResult.data.usagePercentage;
	}

	// Get network stats from network.overview()
	let netInputBytes = 0;
	let netOutputBytes = 0;
	const networkOverview = await osutils.network.overview();
	if (networkOverview.success) {
		netInputBytes = networkOverview.data.totalRxBytes.toBytes();
		netOutputBytes = networkOverview.data.totalTxBytes.toBytes();
	}

	// Get Block I/O from disk.stats()
	let blockReadBytes = 0;
	let blockWriteBytes = 0;
	const diskStats = await osutils.disk.stats();
	if (diskStats.success && diskStats.data.length > 0) {
		for (const stat of diskStats.data) {
			// Skip virtual, partition and stacked devices
			if (stat.device && !isPhysicalDisk(stat.device)) {
				continue;
			}
			// readBytes and writeBytes are DataSize objects with .toBytes() method
			blockReadBytes += stat.readBytes.toBytes();
			blockWriteBytes += stat.writeBytes.toBytes();
		}
	}

	// Format values similar to docker stats
	const formatBytes = (bytes: number): string => {
		if (bytes >= 1024 * 1024 * 1024) {
			return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}GiB`;
		}
		if (bytes >= 1024 * 1024) {
			return `${(bytes / (1024 * 1024)).toFixed(2)}MiB`;
		}
		if (bytes >= 1024) {
			return `${(bytes / 1024).toFixed(2)}KiB`;
		}
		return `${bytes}B`;
	};

	// Format memory usage similar to docker stats format: "used / total"
	const memUsedFormatted = `${memUsedGB.toFixed(2)}GiB`;
	const memTotalFormatted = `${memTotalGB.toFixed(2)}GiB`;
	const memUsageFormatted = `${memUsedFormatted} / ${memTotalFormatted}`;

	// Format network I/O
	const netInputMb = netInputBytes / (1024 * 1024);
	const netOutputMb = netOutputBytes / (1024 * 1024);
	const netIOFormatted = `${netInputMb.toFixed(2)}MB / ${netOutputMb.toFixed(2)}MB`;

	// Format Block I/O
	const blockIOFormatted = `${formatBytes(blockReadBytes)} / ${formatBytes(blockWriteBytes)}`;

	// Create a stat object compatible with recordAdvancedStats
	return {
		CPUPerc: `${cpuUsage.toFixed(2)}%`,
		MemPerc: `${memUsedPercent.toFixed(2)}%`,
		MemUsage: memUsageFormatted,
		BlockIO: blockIOFormatted,
		NetIO: netIOFormatted,
		Container: "dokploy",
		ID: "host-system",
		Name: "dokploy",
	};
};

export const getAdvancedStats = async (appName: string) => {
	return {
		cpu: await readStatsFile(appName, "cpu"),
		memory: await readStatsFile(appName, "memory"),
		disk: await readStatsFile(appName, "disk"),
		network: await readStatsFile(appName, "network"),
		block: await readStatsFile(appName, "block"),
	};
};

type StatType = "cpu" | "memory" | "disk" | "network" | "block";

const MAX_ENTRIES = 288;
const FLUSH_INTERVAL_MS = 30_000;

// Live monitoring records a sample every few seconds; rewriting every history file on each
// sample was the main disk cost, so history lives in memory and is flushed periodically.
const statsCache = new Map<string, StatsEntry[]>();
const dirtyStats = new Set<string>();
let flushTimer: NodeJS.Timeout | null = null;

const statsKey = (appName: string, statType: StatType) =>
	`${appName}/${statType}`;

const readStatsFromDisk = async (
	appName: string,
	statType: StatType,
): Promise<StatsEntry[]> => {
	try {
		const { MONITORING_PATH } = paths();
		const filePath = `${MONITORING_PATH}/${appName}/${statType}.json`;
		const data = await promises.readFile(filePath, "utf-8");
		const parsed = JSON.parse(data);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
};

export const flushStatsToDisk = async () => {
	const { MONITORING_PATH } = paths();
	const keys = [...dirtyStats];
	dirtyStats.clear();
	for (const key of keys) {
		const stats = statsCache.get(key);
		if (!stats) continue;
		const [appName] = key.split("/");
		try {
			await promises.mkdir(`${MONITORING_PATH}/${appName}`, {
				recursive: true,
			});
			await promises.writeFile(
				`${MONITORING_PATH}/${key}.json`,
				JSON.stringify(stats),
			);
		} catch (error) {
			console.error(`Failed to persist monitoring stats for ${key}`, error);
		}
	}
};

const scheduleFlush = () => {
	if (flushTimer) return;
	flushTimer = setTimeout(() => {
		flushTimer = null;
		void flushStatsToDisk();
	}, FLUSH_INTERVAL_MS);
	flushTimer.unref();
};

const getCachedStats = async (appName: string, statType: StatType) => {
	const key = statsKey(appName, statType);
	let stats = statsCache.get(key);
	if (!stats) {
		stats = await readStatsFromDisk(appName, statType);
		statsCache.set(key, stats);
	}
	return stats;
};

// Callers type the entries themselves, as they did when this returned parsed JSON.
export const readStatsFile = async (
	appName: string,
	statType: StatType,
): Promise<any[]> => {
	const cached = statsCache.get(statsKey(appName, statType));
	if (cached) return [...cached];
	return readStatsFromDisk(appName, statType);
};

export const updateStatsFile = async (
	appName: string,
	statType: StatType,
	value: number | string | unknown,
): Promise<StatsEntry> => {
	const stats = await getCachedStats(appName, statType);
	const entry: StatsEntry = { value, time: new Date() };
	stats.push(entry);
	if (stats.length > MAX_ENTRIES) {
		stats.splice(0, stats.length - MAX_ENTRIES);
	}
	dirtyStats.add(statsKey(appName, statType));
	scheduleFlush();
	return entry;
};

export const readLastValueStatsFile = async (
	appName: string,
	statType: StatType,
) => {
	const stats = await readStatsFile(appName, statType);
	return stats[stats.length - 1] || null;
};

export const getLastAdvancedStatsFile = async (appName: string) => {
	return {
		cpu: await readLastValueStatsFile(appName, "cpu"),
		memory: await readLastValueStatsFile(appName, "memory"),
		disk: await readLastValueStatsFile(appName, "disk"),
		network: await readLastValueStatsFile(appName, "network"),
		block: await readLastValueStatsFile(appName, "block"),
	};
};
