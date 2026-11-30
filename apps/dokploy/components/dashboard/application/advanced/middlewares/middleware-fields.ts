import type { MiddlewareType } from "@dokploy/server/db/schema";

type FieldKind = "text" | "number" | "list" | "keyValue" | "boolean";

interface Field {
	path: string;
	label: string;
	kind: FieldKind;
	placeholder?: string;
	description?: string;
}

interface MiddlewareDefinition {
	label: string;
	description: string;
	fields: Field[];
	example: Record<string, string | boolean>;
}

export type FieldValues = Record<string, string | boolean>;

const sourceFields: Field[] = [
	{
		path: "sourceCriterion.ipStrategy.depth",
		label: "IP depth",
		kind: "number",
		placeholder: "1",
		description:
			"Use when there is a proxy in front of Traefik. Leave empty to use the connection IP.",
	},
	{
		path: "sourceCriterion.requestHeaderName",
		label: "Group by header",
		kind: "text",
		placeholder: "X-Api-Key",
		description: "Count requests per header value instead of per IP.",
	},
];

export const middlewareDefinitions: Record<
	MiddlewareType,
	MiddlewareDefinition
> = {
	rateLimit: {
		label: "Rate Limit",
		description: "Limit how many requests a client can make per period.",
		fields: [
			{
				path: "average",
				label: "Average",
				kind: "number",
				placeholder: "100",
				description: "Allowed requests per period.",
			},
			{
				path: "burst",
				label: "Burst",
				kind: "number",
				placeholder: "50",
				description: "Extra requests allowed in a short spike.",
			},
			{ path: "period", label: "Period", kind: "text", placeholder: "1s" },
			...sourceFields,
		],
		example: { average: "10", burst: "20", period: "1s" },
	},
	inFlightReq: {
		label: "In-Flight Requests",
		description: "Limit how many requests a client can have open at once.",
		fields: [
			{ path: "amount", label: "Amount", kind: "number", placeholder: "10" },
			...sourceFields,
		],
		example: { amount: "10" },
	},
	ipAllowList: {
		label: "IP Allow List",
		description: "Only allow requests from these IPs or ranges.",
		fields: [
			{
				path: "sourceRange",
				label: "Allowed IPs / ranges",
				kind: "list",
				placeholder: "192.168.1.0/24, 10.0.0.1",
			},
			{
				path: "ipStrategy.depth",
				label: "IP depth",
				kind: "number",
				placeholder: "1",
				description: "Use when there is a proxy in front of Traefik.",
			},
		],
		example: { sourceRange: "192.168.1.0/24, 10.0.0.0/8" },
	},
	buffering: {
		label: "Buffering",
		description: "Limit the size of request and response bodies.",
		fields: [
			{
				path: "maxRequestBodyBytes",
				label: "Max request body (bytes)",
				kind: "number",
				placeholder: "10485760",
			},
			{
				path: "maxResponseBodyBytes",
				label: "Max response body (bytes)",
				kind: "number",
			},
			{
				path: "retryExpression",
				label: "Retry expression",
				kind: "text",
				placeholder: "IsNetworkError() && Attempts() < 2",
			},
		],
		example: { maxRequestBodyBytes: "10485760" },
	},
	circuitBreaker: {
		label: "Circuit Breaker",
		description: "Stop sending traffic to the app while it is failing.",
		fields: [
			{
				path: "expression",
				label: "Expression",
				kind: "text",
				placeholder: "NetworkErrorRatio() > 0.30",
			},
			{
				path: "checkPeriod",
				label: "Check period",
				kind: "text",
				placeholder: "100ms",
			},
			{
				path: "fallbackDuration",
				label: "Fallback duration",
				kind: "text",
				placeholder: "10s",
			},
			{
				path: "recoveryDuration",
				label: "Recovery duration",
				kind: "text",
				placeholder: "10s",
			},
		],
		example: { expression: "ResponseCodeRatio(500, 600, 0, 600) > 0.25" },
	},
	retry: {
		label: "Retry",
		description: "Retry the request when the app does not respond.",
		fields: [
			{ path: "attempts", label: "Attempts", kind: "number", placeholder: "3" },
			{
				path: "initialInterval",
				label: "Initial interval",
				kind: "text",
				placeholder: "100ms",
			},
		],
		example: { attempts: "3", initialInterval: "100ms" },
	},
	headers: {
		label: "Headers",
		description: "Add or remove request/response headers and security headers.",
		fields: [
			{
				path: "customRequestHeaders",
				label: "Request headers",
				kind: "keyValue",
				placeholder: "X-Script-Name: test",
				description: "One per line. An empty value removes the header.",
			},
			{
				path: "customResponseHeaders",
				label: "Response headers",
				kind: "keyValue",
				placeholder: "X-Powered-By:",
				description: "One per line. An empty value removes the header.",
			},
			{
				path: "accessControlAllowOriginList",
				label: "CORS allowed origins",
				kind: "list",
				placeholder: "https://example.com",
			},
			{
				path: "accessControlAllowMethods",
				label: "CORS allowed methods",
				kind: "list",
				placeholder: "GET, POST, OPTIONS",
			},
			{
				path: "stsSeconds",
				label: "HSTS max age (seconds)",
				kind: "number",
				placeholder: "31536000",
			},
			{
				path: "stsIncludeSubdomains",
				label: "HSTS include subdomains",
				kind: "boolean",
			},
			{ path: "frameDeny", label: "Deny iframes", kind: "boolean" },
			{
				path: "contentTypeNosniff",
				label: "No content type sniffing",
				kind: "boolean",
			},
		],
		example: {
			customResponseHeaders: "X-Powered-By:",
			frameDeny: true,
			contentTypeNosniff: true,
		},
	},
	compress: {
		label: "Compress",
		description: "Compress responses with gzip, brotli or zstd.",
		fields: [
			{
				path: "excludedContentTypes",
				label: "Excluded content types",
				kind: "list",
				placeholder: "text/event-stream",
			},
			{
				path: "minResponseBodyBytes",
				label: "Min response size (bytes)",
				kind: "number",
				placeholder: "1024",
			},
		],
		example: { minResponseBodyBytes: "1024" },
	},
	stripPrefix: {
		label: "Strip Prefix",
		description: "Remove a prefix from the path before it reaches the app.",
		fields: [
			{
				path: "prefixes",
				label: "Prefixes",
				kind: "list",
				placeholder: "/api",
			},
		],
		example: { prefixes: "/api" },
	},
	addPrefix: {
		label: "Add Prefix",
		description: "Add a prefix to the path before it reaches the app.",
		fields: [
			{ path: "prefix", label: "Prefix", kind: "text", placeholder: "/app" },
		],
		example: { prefix: "/app" },
	},
	replacePath: {
		label: "Replace Path",
		description: "Replace the whole path before it reaches the app.",
		fields: [
			{ path: "path", label: "Path", kind: "text", placeholder: "/foo" },
		],
		example: { path: "/foo" },
	},
	replacePathRegex: {
		label: "Replace Path Regex",
		description: "Rewrite the path with a regex.",
		fields: [
			{
				path: "regex",
				label: "Regex",
				kind: "text",
				placeholder: "^/api/(.*)",
			},
			{
				path: "replacement",
				label: "Replacement",
				kind: "text",
				placeholder: "/$1",
			},
		],
		example: { regex: "^/api/(.*)", replacement: "/$1" },
	},
	redirectScheme: {
		label: "Redirect Scheme",
		description: "Redirect requests to another scheme, like http to https.",
		fields: [
			{ path: "scheme", label: "Scheme", kind: "text", placeholder: "https" },
			{ path: "port", label: "Port", kind: "text", placeholder: "443" },
			{ path: "permanent", label: "Permanent", kind: "boolean" },
		],
		example: { scheme: "https", permanent: true },
	},
};

const splitList = (value: string) =>
	value
		.split(/[\n,]/)
		.map((item) => item.trim())
		.filter(Boolean);

const parseKeyValue = (value: string) => {
	const result: Record<string, string> = {};
	for (const line of value.split("\n")) {
		const index = line.indexOf(":");
		if (index === -1) continue;
		const key = line.slice(0, index).trim();
		if (key) result[key] = line.slice(index + 1).trim();
	}
	return result;
};

const setPath = (
	target: Record<string, unknown>,
	path: string,
	value: unknown,
) => {
	const keys = path.split(".");
	let current = target;
	for (const key of keys.slice(0, -1)) {
		current[key] = (current[key] as Record<string, unknown>) || {};
		current = current[key] as Record<string, unknown>;
	}
	current[keys[keys.length - 1] as string] = value;
};

const getPath = (source: Record<string, unknown>, path: string) =>
	path
		.split(".")
		.reduce<unknown>(
			(value, key) => (value as Record<string, unknown> | undefined)?.[key],
			source,
		);

export const toConfig = (type: MiddlewareType, values: FieldValues) => {
	const config: Record<string, unknown> = {};
	for (const field of middlewareDefinitions[type].fields) {
		const raw = values[field.path];
		if (field.kind === "boolean") {
			if (raw === true) setPath(config, field.path, true);
			continue;
		}
		if (typeof raw !== "string" || raw.trim() === "") continue;
		if (field.kind === "number") setPath(config, field.path, Number(raw));
		else if (field.kind === "list") setPath(config, field.path, splitList(raw));
		else if (field.kind === "keyValue")
			setPath(config, field.path, parseKeyValue(raw));
		else setPath(config, field.path, raw.trim());
	}
	return config;
};

export const toValues = (
	type: MiddlewareType,
	config: Record<string, unknown>,
) => {
	const values: FieldValues = {};
	for (const field of middlewareDefinitions[type].fields) {
		const value = getPath(config, field.path);
		if (value === undefined || value === null) continue;
		if (field.kind === "boolean") values[field.path] = value === true;
		else if (field.kind === "list" && Array.isArray(value))
			values[field.path] = value.join(", ");
		else if (field.kind === "keyValue" && typeof value === "object")
			values[field.path] = Object.entries(value)
				.map(([key, val]) => `${key}: ${val}`)
				.join("\n");
		else values[field.path] = String(value);
	}
	return values;
};
