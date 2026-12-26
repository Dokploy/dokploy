import { isIP } from "node:net";
import path from "node:path";
import { db } from "@dokploy/server/db";
import { getPublicIpWithFallback } from "@dokploy/server/wss/utils";
import type { WebSocket } from "ws";

export const DEMO_IP_MASK = "***.***.***.***";
export const DEMO_KEY_MASK = "********";

const REFRESH_MS = 60_000;
const SOCKET_FLUSH_MS = 100;
const PRIVATE_KEY_BLOCK =
	/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const SWARM_JOIN_TOKEN = /SWMTKN-1-[0-9a-z]+-[0-9a-z]+/gi;
const HIDDEN_FILES = /(?:^|\/)acme\.json$/i;
const HIDDEN_PROCEDURES = new Set([
	"ai.getModels",
	"docker.readContainerFile",
	"dockerVolume.listVolumeFiles",
	"dockerVolume.readVolumeFile",
	"sandbox.readFile",
	"settings.readTraefikEnv",
]);
const MASKED_TOKENS = new Set([
	"admin.getAgentSettings",
	"server.getAgentSettings",
]);
const IGNORED_IPS = new Set(["127.0.0.1", "0.0.0.0", "::1", "::"]);

let ipRules: [RegExp, string][] = [];
let loadedAt = 0;
let loading: Promise<void> | null = null;

const escapeRegExp = (value: string) =>
	value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toRules = (ip: string): [RegExp, string][] => {
	if (isIP(ip) === 6) {
		return [
			[
				new RegExp(`(?<![0-9a-f:])${escapeRegExp(ip)}(?![0-9a-f:])`, "gi"),
				DEMO_IP_MASK,
			],
		];
	}
	return [
		[new RegExp(`(?<![\\d.])${escapeRegExp(ip)}(?!\\d)`, "g"), DEMO_IP_MASK],
		[
			new RegExp(
				`(?<!\\d)${escapeRegExp(ip.replaceAll(".", "-"))}(?!\\d)`,
				"g",
			),
			DEMO_IP_MASK.replaceAll(".", "-"),
		],
	];
};

const loadServerIps = async () => {
	const [settings, servers, publicIp] = await Promise.all([
		db.query.webServerSettings.findFirst({ columns: { serverIp: true } }),
		db.query.server.findMany({ columns: { ipAddress: true } }),
		getPublicIpWithFallback().catch(() => null),
	]);
	const ips = new Set(
		[settings?.serverIp, publicIp, ...servers.map((s) => s.ipAddress)]
			.map((ip) => ip?.trim() ?? "")
			.filter((ip) => isIP(ip) !== 0 && !IGNORED_IPS.has(ip)),
	);
	ipRules = [...ips].flatMap(toRules);
	loadedAt = Date.now();
};

const refreshServerIps = async () => {
	if (Date.now() - loadedAt < REFRESH_MS) return;
	loading ??= loadServerIps()
		.catch((error) => console.error("Demo: could not load server IPs", error))
		.finally(() => {
			loading = null;
		});
	await loading;
};

export const hideInText = (text: string) =>
	ipRules.reduce(
		(result, [rule, mask]) => result.replace(rule, mask),
		text
			.replace(PRIVATE_KEY_BLOCK, DEMO_KEY_MASK)
			.replace(SWARM_JOIN_TOKEN, DEMO_KEY_MASK),
	);

const hideInValue = (value: unknown): unknown => {
	if (typeof value === "string") return hideInText(value);
	if (Array.isArray(value)) return value.map(hideInValue);
	if (value && typeof value === "object") {
		const prototype = Object.getPrototypeOf(value);
		if (prototype !== Object.prototype && prototype !== null) return value;
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, hideInValue(item)]),
		);
	}
	return value;
};

export const hideServerDetails = async <T>(value: T): Promise<T> => {
	await refreshServerIps();
	return hideInValue(value) as T;
};

export const maskToken = <T>(procedure: string, value: T): T =>
	MASKED_TOKENS.has(procedure) && value && typeof value === "object"
		? ({ ...value, token: DEMO_KEY_MASK } as T)
		: value;

export const maskContainerEnv = <T>(procedure: string, value: T): T => {
	if (procedure !== "docker.getConfig") return value;
	const container = value as { Config?: { Env?: string[] | null } } | undefined;
	if (!container?.Config?.Env) return value;
	return {
		...container,
		Config: {
			...container.Config,
			Env: container.Config.Env.map(
				(entry) => `${entry.split("=")[0]}=${DEMO_KEY_MASK}`,
			),
		},
	} as T;
};

const cleanPath = (value: string) =>
	path.posix.normalize(value.trim().replaceAll("\\", "/")).replace(/\/+$/, "");

const hasHiddenPath = (input: unknown): boolean => {
	if (typeof input === "string") return HIDDEN_FILES.test(cleanPath(input));
	if (Array.isArray(input)) return input.some(hasHiddenPath);
	if (input && typeof input === "object") {
		return Object.values(input).some(hasHiddenPath);
	}
	return false;
};

export const isHiddenInDemo = (procedure: string, input: unknown) =>
	HIDDEN_PROCEDURES.has(procedure) || hasHiddenPath(input);

// Log output arrives in arbitrary chunks, so an unfinished line waits for the
// rest: otherwise an IP split between two chunks would get past the mask.
export const hideServerDetailsInSocket = async (ws: WebSocket) => {
	await refreshServerIps();
	const send = ws.send.bind(ws);
	const close = ws.close.bind(ws);
	let pending = "";
	let flushTimer: ReturnType<typeof setTimeout> | undefined;

	const flush = () => {
		clearTimeout(flushTimer);
		if (!pending) return;
		const text = pending;
		pending = "";
		send(hideInText(text));
	};

	ws.send = ((data: unknown) => {
		if (typeof data !== "string") return send(data as Buffer);
		clearTimeout(flushTimer);
		pending += data;
		const lineEnd =
			Math.max(pending.lastIndexOf("\n"), pending.lastIndexOf("\r")) + 1;
		if (lineEnd > 0) {
			send(hideInText(pending.slice(0, lineEnd)));
			pending = pending.slice(lineEnd);
		}
		if (pending) flushTimer = setTimeout(flush, SOCKET_FLUSH_MS);
	}) as WebSocket["send"];
	ws.close = (...args) => {
		flush();
		close(...args);
	};
	ws.once("close", () => clearTimeout(flushTimer));
};
