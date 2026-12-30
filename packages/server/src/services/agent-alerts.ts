import { db } from "@dokploy/server/db";
import {
	type AgentConfig,
	type AgentHostMetrics,
	agentMetrics,
	member,
	server,
	webServerSettings,
} from "@dokploy/server/db/schema";
import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import {
	getServerThresholdNotifications,
	sendServerThresholdNotifications,
} from "../utils/notifications/server-threshold";
import { getInstanceOwnerId } from "./admin";
import { getWebServerSettings } from "./web-server-settings";

const resources = { cpu: "CPU", memory: "Memory", disk: "Disk" } as const;
type Resource = keyof typeof resources;
const keys = Object.keys(resources) as Resource[];
type Sample = { host: AgentHostMetrics; createdAt: Date };

const windowMinutes = (config: AgentConfig) =>
	config.thresholds.windowMinutes ?? 5;
const reportCount = (config: AgentConfig) =>
	Math.ceil((windowMinutes(config) * 60) / config.interval);

function percentage(host: AgentHostMetrics, key: Resource) {
	if (key === "cpu") return host.cpu;
	const [used, total] =
		key === "memory"
			? [host.memUsed, host.memTotal]
			: [host.diskUsed, host.diskTotal];
	return total > 0 ? (used / total) * 100 : Number.NaN;
}

// Newest first. A gap or a replayed batch must not turn a single spike into
// a full window, or resolve an alert while the server is offline.
export function evaluateAgentAlerts(
	config: AgentConfig,
	rows: Sample[],
	now: Date,
) {
	const { thresholds, interval } = config;
	const minutes = windowMinutes(config);
	const step = interval * 1000;
	const count = reportCount(config);
	const latest = rows[0];
	if (
		!latest ||
		rows.length < count ||
		now.getTime() - latest.createdAt.getTime() > step * 1.5
	)
		return;
	const samples = rows.slice(0, count);
	for (let i = 1; i < samples.length; i++) {
		const gap =
			samples[i - 1]!.createdAt.getTime() - samples[i]!.createdAt.getTime();
		if (gap < step / 2 || gap > step * 1.5) return;
	}

	const active = new Set(thresholds.active);
	const changes = [];
	for (const key of keys) {
		const threshold = thresholds[key];
		if (!threshold) continue;
		const value =
			samples.reduce((sum, { host }) => sum + percentage(host, key), 0) / count;
		if (!Number.isFinite(value)) continue;
		const above = value > threshold;
		if (above === active.has(key)) continue;
		if (above) active.add(key);
		else active.delete(key);
		const type = resources[key];
		const available =
			key === "disk"
				? ` ${((latest.host.diskTotal - latest.host.diskUsed) / 2 ** 30).toFixed(2)} GiB free.`
				: "";
		changes.push({
			Type: type,
			Value: value,
			Threshold: threshold,
			Resolved: !above,
			Timestamp: latest.createdAt.toISOString(),
			Message: `${minutes}-minute average ${type} usage is ${above ? "above" : "back at or below"} ${threshold}%.${available}`,
		});
	}
	if (changes.length) return { active: [...active], changes };
}

async function destination(serverId: string | null) {
	if (serverId) {
		const remote = await db.query.server.findFirst({
			where: eq(server.serverId, serverId),
			columns: { organizationId: true, name: true },
		});
		if (remote)
			return {
				...remote,
				filter: and(
					eq(server.serverId, serverId),
					eq(server.organizationId, remote.organizationId),
				),
			};
		return;
	}
	const settings = await getWebServerSettings();
	if (!settings) return;
	const userId = settings.instanceOwnerId ?? (await getInstanceOwnerId());
	if (!userId) return;
	const owner = await db.query.member.findFirst({
		columns: { organizationId: true },
		where: and(eq(member.userId, userId), eq(member.role, "owner")),
		orderBy: [desc(member.isDefault), asc(member.createdAt), asc(member.id)],
	});
	if (owner)
		return {
			organizationId: owner.organizationId,
			name: "Dokploy",
			filter: eq(webServerSettings.id, settings.id),
		};
}

export async function checkAgentAlerts(
	serverId: string | null,
	config: AgentConfig,
	now: Date,
) {
	if (!config.token || !keys.some((key) => config.thresholds[key])) return;
	const minutes = windowMinutes(config);
	const rows = await db.query.agentMetrics.findMany({
		columns: { host: true, createdAt: true },
		where: and(
			serverId
				? eq(agentMetrics.serverId, serverId)
				: isNull(agentMetrics.serverId),
			eq(agentMetrics.type, "1m"),
			gte(
				agentMetrics.createdAt,
				new Date(now.getTime() - (minutes * 60 + config.interval) * 1000),
			),
			lte(agentMetrics.createdAt, now),
		),
		orderBy: desc(agentMetrics.createdAt),
		limit: reportCount(config),
	});
	const result = evaluateAgentAlerts(config, rows, now);
	if (!result) return;
	const target = await destination(serverId);
	if (!target) return;
	const channels = await getServerThresholdNotifications(target.organizationId);
	// A channel enabled during an incident should still get the first alert.
	if (!channels.length && result.changes.some((change) => !change.Resolved))
		return;

	// Claim just this transition, even across overlapping ticks or panel restarts.
	// Compare the previous thresholds so a concurrent settings edit wins.
	const table = serverId ? server : webServerSettings;
	const updated = await db
		.update(table)
		.set({
			agentConfig: sql`jsonb_set(${table.agentConfig}, '{thresholds,active}', ${JSON.stringify(result.active)}::jsonb)`,
		})
		.where(
			and(
				target.filter,
				sql`${table.agentConfig} -> 'thresholds' = ${JSON.stringify(config.thresholds)}::jsonb`,
			),
		)
		.returning({ id: serverId ? server.serverId : webServerSettings.id });
	if (!updated.length) return;

	for (const change of result.changes) {
		await sendServerThresholdNotifications(channels, {
			...change,
			ServerName: target.name,
		});
	}
}
