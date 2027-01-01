import { timingSafeEqual } from "node:crypto";
import { db } from "@dokploy/server/db";
import {
	type AgentConfig,
	type AgentContainerMetrics,
	type AgentMetricType,
	agentMetrics,
	member,
	server,
} from "@dokploy/server/db/schema";
import { and, asc, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { scheduleJob } from "node-schedule";
import { z } from "zod";
import { IS_CLOUD } from "../constants";
import { checkAgentAlerts } from "./agent-alerts";
import { getWebServerSettings } from "./web-server-settings";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const ROLLUPS: {
	from: AgentMetricType;
	to: AgentMetricType;
	window: number;
}[] = [
	{ from: "1m", to: "10m", window: 10 * MINUTE },
	{ from: "10m", to: "20m", window: 20 * MINUTE },
	{ from: "20m", to: "120m", window: 120 * MINUTE },
	{ from: "120m", to: "480m", window: 480 * MINUTE },
];

const RETENTION: Record<Exclude<AgentMetricType, "480m">, number> = {
	"1m": HOUR,
	"10m": 12 * HOUR,
	"20m": 24 * HOUR,
	"120m": 7 * 24 * HOUR,
};

export const AGENT_METRIC_RANGES = {
	"1h": { type: "1m", duration: HOUR, bucket: MINUTE },
	"12h": { type: "10m", duration: 12 * HOUR, bucket: 10 * MINUTE },
	"24h": { type: "20m", duration: 24 * HOUR, bucket: 20 * MINUTE },
	"7d": { type: "120m", duration: 7 * 24 * HOUR, bucket: 120 * MINUTE },
	"30d": { type: "480m", duration: 30 * 24 * HOUR, bucket: 480 * MINUTE },
} as const satisfies Record<
	string,
	{ type: AgentMetricType; duration: number; bucket: number }
>;

export type AgentMetricRange = keyof typeof AGENT_METRIC_RANGES;

const num = z.number().finite().nonnegative().catch(0);

export const agentPayloadSchema = z.object({
	timestamp: z.number().int().positive(),
	info: z.object({
		hostname: z.string().max(255).catch(""),
		os: z.string().max(255).catch(""),
		kernel: z.string().max(255).catch(""),
		arch: z.string().max(64).catch(""),
		cpuModel: z.string().max(255).catch(""),
		cpuCores: num,
	}),
	host: z.object({
		cpu: num,
		load: z.tuple([num, num, num]).catch([0, 0, 0]),
		memUsed: num,
		memTotal: num,
		swapUsed: num,
		swapTotal: num,
		diskUsed: num,
		diskTotal: num,
		diskRead: num,
		diskWrite: num,
		netRx: num,
		netTx: num,
		uptime: num,
	}),
	containers: z
		.array(
			z.object({
				id: z.string().max(64),
				name: z.string().max(255),
				image: z.string().max(512).catch(""),
				service: z.string().max(255).optional(),
				project: z.string().max(255).optional(),
				state: z.string().max(32).catch(""),
				health: z.string().max(32).optional(),
				cpu: num,
				memUsed: num,
				memLimit: num,
				netRx: num,
				netTx: num,
				diskRead: num,
				diskWrite: num,
			}),
		)
		.max(1000)
		.nullable()
		.catch([]),
});

export type AgentPayload = z.infer<typeof agentPayloadSchema>;

type AgentSource = {
	serverId: string | null;
	organizationId: string | null;
	name: string;
	config: AgentConfig;
};

const sameToken = (a: string, b: string) => {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
};

const findAgentSource = async (token: string): Promise<AgentSource | null> => {
	if (!token) return null;

	if (!IS_CLOUD) {
		const settings = await getWebServerSettings();
		const config = settings?.agentConfig;
		if (config?.token && sameToken(config.token, token)) {
			const owner = await db.query.member.findFirst({
				where: eq(member.role, "owner"),
			});
			return {
				serverId: null,
				organizationId: owner?.organizationId ?? null,
				name: "Dokploy",
				config,
			};
		}
	}

	const match = await db.query.server.findFirst({
		where: sql`${server.agentConfig} ->> 'token' = ${token}`,
	});
	if (!match) return null;
	return {
		serverId: match.serverId,
		organizationId: match.organizationId,
		name: match.name,
		config: match.agentConfig,
	};
};

export const ingestAgentMetrics = async (
	token: string,
	payload: AgentPayload,
) => {
	const source = await findAgentSource(token);
	if (!source) return false;

	const createdAt = new Date(Math.min(payload.timestamp, Date.now()));

	await db.insert(agentMetrics).values({
		serverId: source.serverId,
		type: "1m",
		info: payload.info,
		host: payload.host,
		containers: payload.containers ?? [],
		createdAt,
	});

	return true;
};

const bySource = (serverId: string | null) =>
	serverId
		? eq(agentMetrics.serverId, serverId)
		: isNull(agentMetrics.serverId);

const round = (value: number) => Math.round(value * 100) / 100;

const average = <T extends Record<string, unknown>>(
	items: T[],
	count = items.length,
): T => {
	const result: Record<string, unknown> = { ...items[items.length - 1] };
	for (const [key, value] of Object.entries(result)) {
		if (typeof value === "number") {
			result[key] = round(
				items.reduce((sum, item) => sum + ((item[key] as number) ?? 0), 0) /
					count,
			);
		} else if (Array.isArray(value) && typeof value[0] === "number") {
			result[key] = value.map((_, i) =>
				round(
					items.reduce(
						(sum, item) => sum + ((item[key] as number[])?.[i] ?? 0),
						0,
					) / count,
				),
			);
		}
	}
	return result as T;
};

const averageContainers = (rows: AgentContainerMetrics[][]) => {
	const byName = new Map<string, AgentContainerMetrics[]>();
	for (const containers of rows) {
		for (const container of containers) {
			byName.set(container.name, [
				...(byName.get(container.name) ?? []),
				container,
			]);
		}
	}
	// A container missing from a report used nothing then; otherwise a task
	// replaced mid-window counts twice in the service total.
	return [...byName.values()].map((samples) => average(samples, rows.length));
};

// Buckets are filled from the last rollup onward rather than only the newest
// window, so reports the agent buffered during an outage still get rolled up.
const rollupSource = async (serverId: string | null, now: Date) => {
	for (const { from, to, window } of ROLLUPS) {
		const [last] = await db
			.select({ createdAt: agentMetrics.createdAt })
			.from(agentMetrics)
			.where(and(bySource(serverId), eq(agentMetrics.type, to)))
			.orderBy(desc(agentMetrics.createdAt))
			.limit(1);

		const rows = await db
			.select()
			.from(agentMetrics)
			.where(
				and(
					bySource(serverId),
					eq(agentMetrics.type, from),
					last ? gte(agentMetrics.createdAt, last.createdAt) : undefined,
				),
			)
			.orderBy(asc(agentMetrics.createdAt));
		if (rows.length === 0) continue;

		const start = (last?.createdAt ?? rows[0]!.createdAt).getTime();
		const buckets = new Map<number, typeof rows>();
		for (const row of rows) {
			const end =
				start +
				(Math.floor((row.createdAt.getTime() - start) / window) + 1) * window;
			if (end > now.getTime()) break;
			buckets.set(end, [...(buckets.get(end) ?? []), row]);
		}
		if (buckets.size === 0) continue;

		await db.insert(agentMetrics).values(
			[...buckets].map(([end, bucket]) => ({
				serverId,
				type: to,
				info: bucket[bucket.length - 1]!.info,
				host: average(bucket.map((row) => row.host)),
				containers: averageContainers(bucket.map((row) => row.containers)),
				createdAt: new Date(end),
			})),
		);
	}
};

const getAgentConfig = async (serverId: string | null) =>
	serverId
		? (
				await db.query.server.findFirst({
					where: eq(server.serverId, serverId),
				})
			)?.agentConfig
		: (await getWebServerSettings())?.agentConfig;

const deleteExpired = async (
	serverId: string | null,
	now: Date,
	retentionDays?: number,
) => {
	const retention = {
		...RETENTION,
		"480m": (retentionDays ?? 30) * 24 * HOUR,
	};

	for (const [type, duration] of Object.entries(retention)) {
		await db
			.delete(agentMetrics)
			.where(
				and(
					bySource(serverId),
					eq(agentMetrics.type, type as AgentMetricType),
					lt(agentMetrics.createdAt, new Date(now.getTime() - duration)),
				),
			);
	}
};

export const processAgentMetrics = async () => {
	const now = new Date();
	const sources = await db
		.selectDistinct({ serverId: agentMetrics.serverId })
		.from(agentMetrics);

	for (const { serverId } of sources) {
		try {
			await rollupSource(serverId, now);
			const config = await getAgentConfig(serverId);
			await deleteExpired(serverId, now, config?.retentionDays);
			if (config) {
				void checkAgentAlerts(serverId, config, now).catch((error) =>
					console.error(`[agent-alerts] ${serverId ?? "dokploy"}:`, error),
				);
			}
		} catch (error) {
			console.error(`[agent-metrics] ${serverId ?? "dokploy"}:`, error);
		}
	}
};

export const initAgentMetricsJob = () => {
	scheduleJob("agent-metrics", "* * * * *", processAgentMetrics);
};

const inRange = (serverId: string | null, range: AgentMetricRange) => {
	const { type, duration } = AGENT_METRIC_RANGES[range];
	return and(
		bySource(serverId),
		eq(agentMetrics.type, type),
		gte(agentMetrics.createdAt, new Date(Date.now() - duration)),
	);
};

const toBuckets = <T extends { timestamp: number }>(
	points: T[],
	range: AgentMetricRange,
) => {
	const size = AGENT_METRIC_RANGES[range].bucket;
	const buckets = new Map<number, T[]>();
	for (const point of points) {
		const key = Math.floor(point.timestamp / size) * size;
		buckets.set(key, [...(buckets.get(key) ?? []), point]);
	}
	return [...buckets].map(([key, items]) => ({
		...average(items),
		timestamp: key,
	}));
};

const dockerSeries = (
	rows: { createdAt: Date; containers: AgentContainerMetrics[] }[],
	range: AgentMetricRange,
	value: (container: AgentContainerMetrics) => number,
) => {
	const names = [
		...new Set(rows.flatMap((row) => row.containers.map((c) => c.name))),
	];
	return toBuckets(
		rows.map((row) => {
			const point: Record<string, number> = {
				timestamp: row.createdAt.getTime(),
			};
			for (const name of names) point[name] = 0;
			for (const container of row.containers) {
				point[container.name] = round(value(container));
			}
			return point as { timestamp: number } & Record<string, number>;
		}),
		range,
	);
};

export const getAgentHostMetrics = async (
	serverId: string | null,
	range: AgentMetricRange,
) => {
	const rows = await db.query.agentMetrics.findMany({
		columns: { createdAt: true, host: true, info: true, containers: true },
		where: inRange(serverId, range),
		orderBy: asc(agentMetrics.createdAt),
	});
	const ip = serverId
		? (
				await db.query.server.findFirst({
					columns: { ipAddress: true },
					where: eq(server.serverId, serverId),
				})
			)?.ipAddress
		: (await getWebServerSettings())?.serverIp;
	return {
		enabled: !!(await getAgentConfig(serverId))?.token,
		ip: ip ?? null,
		info: rows[rows.length - 1]?.info ?? null,
		points: toBuckets(
			rows.map((row) => ({ ...row.host, timestamp: row.createdAt.getTime() })),
			range,
		),
		docker: {
			cpu: dockerSeries(rows, range, (c) => c.cpu),
			memory: dockerSeries(rows, range, (c) => c.memUsed),
			network: dockerSeries(rows, range, (c) => c.netRx + c.netTx),
		},
	};
};

export const getAgentLatestContainers = async (serverId: string | null) => {
	const latest = await db.query.agentMetrics.findFirst({
		columns: { createdAt: true, containers: true },
		where: and(bySource(serverId), eq(agentMetrics.type, "1m")),
		orderBy: desc(agentMetrics.createdAt),
	});
	return {
		timestamp: latest?.createdAt.getTime() ?? null,
		containers: (latest?.containers ?? []).sort((a, b) => b.cpu - a.cpu),
	};
};

const matchesApp = (container: AgentContainerMetrics, appName: string) =>
	container.name === appName ||
	container.service === appName ||
	(!!container.service && appName.startsWith(`${container.service}.`));

export const belongsToService = (
	container: AgentContainerMetrics,
	serviceAppName: string,
) =>
	container.service === serviceAppName ||
	container.project === serviceAppName ||
	!!container.service?.startsWith(`${serviceAppName}_`);

export const getAgentContainerMetrics = async (
	serverId: string | null,
	/** Every container of the service when left out. */
	appName: string | undefined,
	range: AgentMetricRange,
	serviceAppName?: string,
) => {
	const rows = await db.query.agentMetrics.findMany({
		columns: { createdAt: true, host: true, containers: true },
		where: inRange(serverId, range),
		orderBy: asc(agentMetrics.createdAt),
	});
	const points = rows.flatMap((row) => {
		const matching = row.containers.filter(
			(c) =>
				(!appName || matchesApp(c, appName)) &&
				(!serviceAppName || belongsToService(c, serviceAppName)),
		);
		if (matching.length === 0) return [];
		const total = (key: keyof AgentContainerMetrics) =>
			round(matching.reduce((sum, c) => sum + ((c[key] as number) ?? 0), 0));
		return [
			{
				timestamp: row.createdAt.getTime(),
				replicas: matching.length,
				cpu: total("cpu"),
				memUsed: total("memUsed"),
				// A container without a limit reports all the memory of the server.
				memLimit: Math.min(
					total("memLimit"),
					row.host.memTotal || Number.POSITIVE_INFINITY,
				),
				netRx: total("netRx"),
				netTx: total("netTx"),
				diskRead: total("diskRead"),
				diskWrite: total("diskWrite"),
			},
		];
	});
	return {
		enabled: !!(await getAgentConfig(serverId))?.token,
		points: toBuckets(points, range),
	};
};
