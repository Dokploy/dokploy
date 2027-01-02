import { addDomainToCompose } from "./domain";
import type { ListOrDict } from "./types";
import { getEnvironmentVariablesObject } from "./utils";

export type LabelDomainHost = { host: string; path: string | null };

export type LabelDomain = {
	serviceName: string;
	router: string;
	rule: string;
	hosts: LabelDomainHost[];
	entrypoints: string[];
	https: boolean;
};

const ROUTER_RULE = /^traefik\.http\.routers\.([^.]+)\.rule$/;
const HOST_CALL = /\bHost\(([^)]*)\)/g;
const PATH_PREFIX = /\bPathPrefix\(\s*`([^`]+)`\s*\)/;
const BACKTICK = /`([^`]+)`/g;

// Dokploy names its own routers `${appName}-${uniqueConfigKey}-${entrypoint}`
// (see createDomainLabels); those are already listed from the database.
const isDokployRouter = (router: string, appName: string) =>
	router.startsWith(`${appName}-`) &&
	/^\d+-/.test(router.slice(appName.length + 1));

// Splits on `||` outside parentheses and backticks, so each branch keeps its
// own PathPrefix: Host(`a`) && PathPrefix(`/a`) || Host(`b`) has two branches.
const splitTopLevelOr = (rule: string): string[] => {
	const branches: string[] = [];
	let depth = 0;
	let inBacktick = false;
	let start = 0;
	for (let i = 0; i < rule.length; i++) {
		const char = rule[i];
		if (char === "`") inBacktick = !inBacktick;
		if (inBacktick) continue;
		if (char === "(") depth++;
		if (char === ")") depth--;
		if (depth === 0 && rule.startsWith("||", i)) {
			branches.push(rule.slice(start, i));
			start = i + 2;
			i++;
		}
	}
	branches.push(rule.slice(start));
	return branches;
};

const parseRuleHosts = (rule: string): LabelDomainHost[] =>
	splitTopLevelOr(rule).flatMap((branch) => {
		const path = branch.match(PATH_PREFIX)?.[1] ?? null;
		return [...branch.matchAll(HOST_CALL)].flatMap((call) =>
			[...(call[1] ?? "").matchAll(BACKTICK)].map((m) => ({
				host: m[1] as string,
				path,
			})),
		);
	});

export const parseTraefikLabelDomains = (
	labels: Record<string, string>,
	serviceName: string,
	appName: string,
): LabelDomain[] => {
	const result: LabelDomain[] = [];

	for (const [key, rule] of Object.entries(labels)) {
		const router = key.match(ROUTER_RULE)?.[1];
		if (!router || isDokployRouter(router, appName)) continue;

		const prefix = `traefik.http.routers.${router}.`;
		const entrypointsLabel = labels[`${prefix}entrypoints`];
		const entrypoints = entrypointsLabel
			? entrypointsLabel.split(",").map((e) => e.trim())
			: [];

		result.push({
			serviceName,
			router,
			rule,
			hosts: parseRuleHosts(rule),
			entrypoints,
			https:
				labels[`${prefix}tls`] === "true" ||
				Object.keys(labels).some((l) => l.startsWith(`${prefix}tls.`)) ||
				// Dokploy's Traefik enables TLS on the websecure entrypoint itself.
				entrypoints.includes("websecure"),
		});
	}

	return result;
};

export const toLabelRecord = (
	labels: ListOrDict | undefined,
): Record<string, string> => {
	if (!labels) return {};
	if (Array.isArray(labels)) {
		return Object.fromEntries(
			labels.map((label) => {
				const index = label.indexOf("=");
				return index === -1
					? [label, ""]
					: [label.slice(0, index), label.slice(index + 1)];
			}),
		);
	}
	return Object.fromEntries(
		Object.entries(labels).map(([key, value]) => [key, String(value ?? "")]),
	);
};

// Covers the docker compose forms used in labels: $VAR, ${VAR},
// ${VAR:-default}, ${VAR-default} and $$ for a literal $. Unknown variables are
// left as written so the UI shows what is unresolved.
const VARIABLE =
	/\$\$|\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?-)([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g;

export const interpolateEnv = (
	value: string,
	env: Record<string, string>,
): string =>
	value.replace(VARIABLE, (match, braced, operator, fallback, bare) => {
		if (match === "$$") return "$";
		const current = env[braced ?? bare];
		if (operator === ":-") return current ? current : fallback;
		if (operator === "-") return current ?? fallback;
		return current ?? match;
	});

const getComposeEnv = (compose: ComposeWithEnv): Record<string, string> => {
	const base = {
		APP_NAME: compose.appName,
		COMPOSE_PROJECT_NAME: compose.appName,
	};
	try {
		return {
			...base,
			...getEnvironmentVariablesObject(
				compose.env,
				compose.environment?.project?.env,
				compose.environment?.env,
			),
		};
	} catch {
		// Unresolved vault refs or undecryptable values: vault secrets are not
		// fetched just to render this list, so placeholders stay as written.
		return base;
	}
};

type ComposeWithEnv = Parameters<typeof addDomainToCompose>[0] & {
	environment?: { env: string | null; project?: { env: string | null } };
};

// Reads the same file the "Preview Compose" button shows.
export const getComposeLabelDomains = async (
	compose: ComposeWithEnv,
): Promise<LabelDomain[]> => {
	const spec = await addDomainToCompose(compose, []);
	const env = getComposeEnv(compose);
	return Object.entries(spec?.services ?? {}).flatMap(
		([serviceName, service]) => {
			// Traefik's swarm provider reads service labels (deploy.labels); a
			// stack's top-level labels only land on the task containers.
			const labels = toLabelRecord(
				compose.composeType === "stack"
					? service.deploy?.labels
					: service.labels,
			);
			return parseTraefikLabelDomains(
				Object.fromEntries(
					Object.entries(labels).map(([key, value]) => [
						key,
						interpolateEnv(value, env),
					]),
				),
				serviceName,
				compose.appName,
			);
		},
	);
};
