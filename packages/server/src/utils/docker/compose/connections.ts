import { parse } from "yaml";
import type { ComposeSpecification } from "../types";

const DOKPLOY_NETWORK = "dokploy-network";

export interface ComposeSource {
	appName: string;
	sourceType: string;
	composeType: string;
	composeFile: string;
	randomize: boolean;
	suffix: string;
	isolatedDeployment: boolean;
	serviceNetworks:
		| {
				serviceName: string;
				attachDokployNetwork?: boolean;
				detachDokployNetwork?: boolean;
		  }[]
		| null;
	domains: { serviceName: string | null }[];
}

/** Compose files from Git are only read when they are deployed. */
const readSpecification = ({ sourceType, composeFile }: ComposeSource) => {
	if (sourceType !== "raw") return null;
	try {
		return parse(composeFile, {
			maxAliasCount: 1000,
			merge: true,
		}) as ComposeSpecification | null;
	} catch {
		return null;
	}
};

const REFERENCE = /\$(?:(\w+)|\{(\w+)(?:(:?)([-+?])([^{}]*))?\})/g;
const MAX_NESTING = 10;
const MAX_INSERTED_LENGTH = 8192;
const MAX_VARIABLES = 5000;

/** Anchors can turn a small file into millions of variables, so one compose shares one limit. */
export const createBudget = () => ({ left: 1_000_000 });
type Budget = ReturnType<typeof createBudget>;

/**
 * Replaces `${VAR}` and its default forms the way Docker Compose does. A value is
 * inserted once and never read again, or one that repeats itself would grow without end.
 */
export const interpolateCompose = (
	value: string,
	variables: Record<string, string>,
	total: Budget = createBudget(),
) => {
	if (value.length > total.left) return "";
	total.left -= value.length;

	const MARK = "\0";
	const inserted: string[] = [];
	let left = MAX_INSERTED_LENGTH;
	const insert = (text: string) => {
		if (text.length > left || text.length > total.left) return "";
		left -= text.length;
		total.left -= text.length;
		return `${MARK}${inserted.push(text) - 1}${MARK}`;
	};

	let result = value.replaceAll(MARK, "").replace(/\$\$/g, () => insert("$"));
	// The innermost reference goes first, so a default can hold another one.
	for (let i = 0; i < MAX_NESTING; i++) {
		const next = result.replace(
			REFERENCE,
			(_match, plain, braced, colon, operator, word = "") => {
				const name = plain ?? braced;
				const current = Object.hasOwn(variables, name)
					? variables[name]
					: undefined;
				const isSet = colon ? !!current : current !== undefined;
				if (operator === "+") return isSet ? word : "";
				if (operator === "-" && !isSet) return word;
				return current ? insert(current) : "";
			},
		);
		if (next === result) break;
		result = next;
	}
	return result
		.split(MARK)
		.map((part, i) => (i % 2 === 1 ? inserted[Number(part)] : part))
		.join("");
};

export const readComposeVariables = (
	compose: ComposeSource,
	variables: Record<string, string>,
	budget: Budget,
) => {
	const result: [string, string][] = [];
	const add = (key: string, value: unknown) =>
		result.push([
			key,
			interpolateCompose(String(value ?? ""), variables, budget),
		]);

	for (const service of Object.values(
		readSpecification(compose)?.services ?? {},
	)) {
		const environment = service?.environment ?? {};
		for (const name in environment) {
			if (result.length >= MAX_VARIABLES) return result;
			if (Array.isArray(environment)) {
				const [key = "", ...value] = String(environment[Number(name)]).split(
					"=",
				);
				add(key, value.join("="));
			} else {
				add(name, environment[name]);
			}
		}
	}
	return result;
};

/**
 * Lists the names that reach a compose's services from other services, which takes
 * dokploy-network. It follows what addDomainToCompose does on deploy.
 */
export const getComposeNames = (compose: ComposeSource) => {
	const { appName, composeType, isolatedDeployment } = compose;
	const specification = readSpecification(compose);
	const suffix =
		compose.randomize && compose.suffix ? `-${compose.suffix}` : "";
	const isDokployNetwork = (key: string) =>
		(specification?.networks?.[key]?.name ?? key) === DOKPLOY_NETWORK;

	const attached = new Set<string>();
	const aliases = new Map<string, string[]>();
	for (const [key, service] of Object.entries(specification?.services ?? {})) {
		const name = `${key}${suffix}`;
		const networks = Array.isArray(service?.networks)
			? service.networks.map((network) => [network, null] as const)
			: Object.entries(service?.networks ?? {});
		const joined = networks.filter(([network]) => isDokployNetwork(network));
		if (joined.length > 0) attached.add(name);
		aliases.set(name, [
			...(service?.container_name
				? [`${service.container_name}${suffix}`]
				: []),
			...joined.flatMap(([, options]) => options?.aliases ?? []),
		]);
	}

	// Domains and network settings are saved with the name the service has once deployed.
	for (const { serviceName } of compose.domains) {
		if (serviceName && (!specification || aliases.has(serviceName))) {
			attached.add(serviceName);
		}
	}
	for (const settings of compose.serviceNetworks ?? []) {
		if (settings.detachDokployNetwork) attached.delete(settings.serviceName);
		else if (settings.attachDokployNetwork) attached.add(settings.serviceName);
	}

	const reachable = isolatedDeployment ? [] : [...attached];
	return {
		/** Unique to this compose. */
		hosts: reachable.map((name) =>
			composeType === "stack" ? `${appName}_${name}` : `${appName}-${name}-1`,
		),
		/** Short names, often as common as `redis` or `api`. */
		names: reachable.flatMap((name) => [name, ...(aliases.get(name) ?? [])]),
		/** Whether the compose finds this name among its own services first. */
		isLocalName: (name: string) =>
			!specification ||
			[...aliases]
				.flat(2)
				.some((local) => local.toLowerCase() === name.toLowerCase()),
	};
};
