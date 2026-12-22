import type { Compose } from "@dokploy/server/services/compose";
import { addDomainToCompose } from "./domain";
import type { ListOrDict } from "./types";

export type LabelDomain = {
	serviceName: string;
	router: string;
	rule: string;
	hosts: string[];
	path: string | null;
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

export const parseTraefikLabelDomains = (
	labels: Record<string, string>,
	serviceName: string,
	appName: string,
): LabelDomain[] => {
	const result: LabelDomain[] = [];

	for (const [key, rule] of Object.entries(labels)) {
		const router = key.match(ROUTER_RULE)?.[1];
		if (!router || isDokployRouter(router, appName)) continue;

		const hosts = [...rule.matchAll(HOST_CALL)].flatMap((call) =>
			[...(call[1] ?? "").matchAll(BACKTICK)].map((m) => m[1] as string),
		);
		const prefix = `traefik.http.routers.${router}.`;
		const entrypoints = labels[`${prefix}entrypoints`];

		result.push({
			serviceName,
			router,
			rule,
			hosts,
			path: rule.match(PATH_PREFIX)?.[1] ?? null,
			entrypoints: entrypoints
				? entrypoints.split(",").map((e) => e.trim())
				: [],
			https:
				labels[`${prefix}tls`] === "true" ||
				Object.keys(labels).some((l) => l.startsWith(`${prefix}tls.`)),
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

// Reads the same file the "Preview Compose" button shows.
export const getComposeLabelDomains = async (
	compose: Compose,
): Promise<LabelDomain[]> => {
	const spec = await addDomainToCompose(compose, []);
	return Object.entries(spec?.services ?? {}).flatMap(
		([serviceName, service]) =>
			parseTraefikLabelDomains(
				// Stacks: the swarm provider reads deploy.labels, the docker provider
				// reads the task containers' labels.
				compose.composeType === "stack"
					? {
							...toLabelRecord(service.labels),
							...toLabelRecord(service.deploy?.labels),
						}
					: toLabelRecord(service.labels),
				serviceName,
				compose.appName,
			),
	);
};
