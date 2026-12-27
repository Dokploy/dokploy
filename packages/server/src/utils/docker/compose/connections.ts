import { parseDocument } from "yaml";

const DOKPLOY_NETWORK = "dokploy-network";
/** Parsing takes most of the time, one or two seconds at this size in the worst case. */
const MAX_FILE_LENGTH = 200_000;
/** Each alias searches the file for its anchor. */
const MAX_ALIASES = 2000;
const ALIAS = /(?:^|[\s,[{:-])\*/g;
const MAX_READ_LENGTH = 1_000_000;
const MAX_NESTING = 10;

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

/**
 * Anchors let a small file stand for a huge one. Everything taken from a compose is
 * charged to one budget before it is used, so the work never outgrows the limit.
 */
export const createBudget = () => {
	let left = MAX_READ_LENGTH;
	return {
		isSpent: () => left <= 0,
		spend: (length: number) => {
			left = length < left ? left - length : 0;
			return left > 0;
		},
	};
};
type Budget = ReturnType<typeof createBudget>;

const isMap = (node: unknown): node is Record<string, unknown> =>
	typeof node === "object" && node !== null && !Array.isArray(node);

const readScalar = (node: unknown, budget: Budget) => {
	if (typeof node === "object" && node !== null) return undefined;
	const text = String(node ?? "");
	return budget.spend(text.length + 1) ? text : undefined;
};

/** Walks a map and the ones it merges with `<<`. Its own keys come first and win. */
function* readMap(
	node: unknown,
	budget: Budget,
	seen = new Set<string>(),
	depth = 0,
): Generator<[string, unknown]> {
	if (!isMap(node) || depth > MAX_NESTING || budget.isSpent()) return;
	for (const key in node) {
		if (!budget.spend(key.length + 1)) return;
		if (key === "<<" || seen.has(key)) continue;
		seen.add(key);
		yield [key, node[key]];
	}
	const merged = node["<<"];
	for (const parent of Array.isArray(merged) ? merged : [merged]) {
		if (!budget.spend(1)) return;
		yield* readMap(parent, budget, seen, depth + 1);
	}
}

const readField = (node: unknown, field: string, budget: Budget) => {
	for (const [key, value] of readMap(node, budget)) {
		if (key === field) return value;
	}
};

function* readList(node: unknown, budget: Budget) {
	if (!Array.isArray(node)) return;
	for (const item of node) {
		if (!budget.spend(1)) return;
		const text = readScalar(item, budget);
		if (text) yield text;
	}
}

/**
 * Writes `--redis-host "cache"` as `--redis-host=cache`, so the flag tells what its
 * value is, as the name of a variable does.
 */
export const joinFlags = (command: string) =>
	command
		.replace(/\\(?=["'])/g, "")
		.replace(/(^|\s)(--?[\w.-]+)\s+(?=[^\s-])/g, "$1$2=")
		.replace(/=(["'])([^\s"'=]+)\1/g, "=$2");

const parseFile = ({ sourceType, composeFile }: ComposeSource) => {
	// Compose files from Git are only read when they are deployed.
	if (sourceType !== "raw" || composeFile.length > MAX_FILE_LENGTH) return null;
	if ((composeFile.match(ALIAS)?.length ?? 0) > MAX_ALIASES) return null;
	try {
		// Without merge, an anchor stays one shared object. Unique keys and pretty errors are quadratic.
		const document = parseDocument(composeFile, {
			merge: false,
			uniqueKeys: false,
			prettyErrors: false,
		});
		if (document.errors.length > 0) return null;
		const file: unknown = document.toJS({ maxAliasCount: -1 });
		return isMap(file) ? file : null;
	} catch {
		return null;
	}
};

/** Reads the variables of a compose and the names its services have on dokploy-network. */
export const readCompose = (compose: ComposeSource, budget: Budget) => {
	const file = parseFile(compose);
	const suffix =
		compose.randomize && compose.suffix ? `-${compose.suffix}` : "";
	const withSuffix = (name: string) => {
		budget.spend(suffix.length);
		return `${name}${suffix}`;
	};

	const dokployNetworks = new Set([DOKPLOY_NETWORK]);
	const networks = readField(file, "networks", budget);
	for (const [key, network] of readMap(networks, budget)) {
		const name = readScalar(readField(network, "name", budget), budget);
		if (name === DOKPLOY_NETWORK) dokployNetworks.add(key);
		else if (name) dokployNetworks.delete(key);
	}

	const variables: [string, string][] = [];
	const aliases = new Map<string, string[]>();
	const attached = new Set<string>();
	const services = readField(file, "services", budget);
	for (const [key, service] of readMap(services, budget)) {
		const name = withSuffix(key);
		const names: string[] = [];
		aliases.set(name, names);

		for (const [field, node] of readMap(service, budget)) {
			if (field === "container_name") {
				const containerName = readScalar(node, budget);
				if (containerName) names.push(withSuffix(containerName));
			} else if (field === "environment") {
				for (const entry of readList(node, budget)) {
					const at = entry.indexOf("=");
					if (at > 0) variables.push([entry.slice(0, at), entry.slice(at + 1)]);
				}
				for (const [variable, value] of readMap(node, budget)) {
					const text = readScalar(value, budget);
					if (text) variables.push([variable, text]);
				}
			} else if (field === "command" || field === "entrypoint") {
				const text =
					readScalar(node, budget) ?? [...readList(node, budget)].join(" ");
				variables.push([field, joinFlags(text)]);
			} else if (field === "networks") {
				for (const network of readList(node, budget)) {
					if (dokployNetworks.has(network)) attached.add(name);
				}
				for (const [network, options] of readMap(node, budget)) {
					if (!dokployNetworks.has(network)) continue;
					attached.add(name);
					const listed = readField(options, "aliases", budget);
					for (const alias of readList(listed, budget)) names.push(alias);
				}
			}
		}
	}

	// Domains and network settings are saved with the name the service has once deployed.
	const exists = (name: string) => !file || aliases.has(name);
	for (const { serviceName } of compose.domains) {
		if (serviceName && exists(serviceName)) attached.add(serviceName);
	}
	for (const settings of compose.serviceNetworks ?? []) {
		if (!exists(settings.serviceName)) continue;
		if (settings.detachDokployNetwork) attached.delete(settings.serviceName);
		else if (settings.attachDokployNetwork) attached.add(settings.serviceName);
	}

	const { appName, composeType, isolatedDeployment } = compose;
	const reachable = isolatedDeployment ? [] : [...attached];
	const localNames = new Set(
		[...aliases].flat(2).map((name) => name.toLowerCase()),
	);
	return {
		variables,
		/** Unique to this compose. */
		hosts: reachable.map((name) =>
			composeType === "stack" ? `${appName}_${name}` : `${appName}-${name}-1`,
		),
		/** Short names, often as common as `redis` or `api`. */
		names: reachable.flatMap((name) => [name, ...(aliases.get(name) ?? [])]),
		/** Whether the compose finds this name among its own services first. */
		isLocalName: (name: string) => !file || localNames.has(name.toLowerCase()),
	};
};

const REFERENCE = /\$(?:(\w+)|\{(\w+)(?:(:?)([-+?])([^{}]*))?\})/g;

/**
 * Replaces `${VAR}` and its default forms the way Docker Compose does. A value is
 * inserted once and never read again, or one that repeats itself would keep growing.
 */
export const interpolateCompose = (
	value: string,
	variables: Record<string, string>,
	budget: Budget,
) => {
	const MARK = "\0";
	const inserted: string[] = [];
	const insert = (text: string) =>
		budget.spend(text.length + 1)
			? `${MARK}${inserted.push(text) - 1}${MARK}`
			: "";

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
