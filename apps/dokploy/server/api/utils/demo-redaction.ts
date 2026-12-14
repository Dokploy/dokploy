import { isNode, isScalar, parseAllDocuments, visit } from "yaml";

export const DEMO_MASK = "********";

const SENSITIVE_KEY =
	/password|passphrase|secret|token|credential|authorization|cookie|^key$|(?:api|access|private|encryption|license|user|consumer|application)key$|accesskeyid|backupcodes|^otp$|env$|envvariables|envvars|buildargs|^args$|^cmd$|command$|^script$|composefile|^content$|^headers$|^(?:oidc|saml|extra)config$|additionalflags|healthcheck|webhookurl|urlcallback|^endpoint$|connectionstring|dsn|^topic$|^metadata$|^errormessage$|labels(?:swarm)?$/i;
const ENV_KEY = /env$|envvariables|envvars|buildargs|buildsecrets/i;
const ENV_ASSIGNMENT = /^(\s*(?:export\s+)?[A-Za-z_][\w.-]*\s*=\s*)(.*)$/;
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----/;
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/?#]*)@/gi;
const FULL_URL = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;

const isSensitiveKey = (key: string) => {
	const name = key.replace(/[-_]/g, "");
	if (/accesskeyid/i.test(name)) return true;
	return (
		SENSITIVE_KEY.test(name) &&
		!/ids?$/i.test(key) &&
		!/At$/.test(key) &&
		!/^previewlabels$/i.test(name)
	);
};

const closesQuote = (text: string, quote: string) => {
	for (let index = 0; index < text.length; index++) {
		if (quote === '"' && text[index] === "\\") {
			index++;
		} else if (text[index] === quote) {
			return true;
		}
	}
	return false;
};

const maskEnvLine = (line: string) => {
	const assignment = ENV_ASSIGNMENT.exec(line);
	if (!assignment) return DEMO_MASK;
	const [, name = "", value = ""] = assignment;
	return value.trim() ? `${name}${DEMO_MASK}` : name;
};

const maskEnv = (text: string) => {
	const lines: string[] = [];
	let quote = "";
	for (const line of text.split(/\r?\n/)) {
		if (quote) {
			if (closesQuote(line, quote)) quote = "";
			continue;
		}
		const trimmed = line.trim();
		if (!trimmed) {
			lines.push(line);
			continue;
		}
		if (trimmed.startsWith("#")) {
			lines.push(`# ${DEMO_MASK}`);
			continue;
		}
		const value = ENV_ASSIGNMENT.exec(line)?.[2]?.trim() ?? "";
		const opener = value[0];
		if (
			(opener === '"' || opener === "'") &&
			!closesQuote(value.slice(1), opener)
		) {
			quote = opener;
		}
		lines.push(maskEnvLine(line));
	}
	return lines.join("\n");
};

const maskYaml = (text: string) => {
	try {
		const documents = parseAllDocuments(text);
		if (
			!Array.isArray(documents) ||
			documents.some((document) => document.errors.length > 0)
		) {
			return DEMO_MASK;
		}
		return documents
			.map((document) => {
				document.comment = null;
				document.commentBefore = null;
				visit(document, (key, node) => {
					if (!isNode(node)) return;
					node.comment = null;
					node.commentBefore = null;
					if (
						!isScalar(node) ||
						key === "key" ||
						node.value === null ||
						typeof node.value === "boolean"
					) {
						return;
					}
					node.value =
						typeof node.value === "string"
							? maskEnvLine(node.value)
							: DEMO_MASK;
				});
				return document.toString();
			})
			.join("");
	} catch {
		return DEMO_MASK;
	}
};

const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

const maskText = (key: string, text: string): string => {
	if (!text || text === DEMO_MASK) return text;
	const json = /^\s*[[{]/.test(text) ? parseJson(text) : undefined;
	if (json !== undefined) return JSON.stringify(maskValue(key, json));
	const name = key.replace(/[-_]/g, "");
	if (ENV_KEY.test(name)) return maskEnv(text);
	if (/composefile/i.test(name)) return maskYaml(text);
	return DEMO_MASK;
};

const maskValue = (key: string, value: unknown): unknown => {
	if (typeof value === "string") return maskText(key, value);
	if (Array.isArray(value)) return value.map((item) => maskValue(key, item));
	if (value === null || typeof value !== "object" || value instanceof Date) {
		return value;
	}
	return Object.fromEntries(
		Object.entries(value).map(([name, field]) => [
			name,
			maskValue(name, field),
		]),
	);
};

const maskInlineSecrets = (text: string) => {
	if (PRIVATE_KEY.test(text)) return DEMO_MASK;
	const masked = text.replace(
		URL_USERINFO,
		(_match, scheme: string, userinfo: string) =>
			`${scheme}${userinfo.includes(":") ? `${DEMO_MASK}:${DEMO_MASK}` : DEMO_MASK}@`,
	);
	if (!FULL_URL.test(masked)) return masked;
	try {
		const url = new URL(masked);
		if (!url.search && !url.hash) return masked;
		for (const name of new Set(url.searchParams.keys())) {
			url.searchParams.set(name, DEMO_MASK);
		}
		if (url.hash) url.hash = DEMO_MASK;
		return url.toString();
	} catch {
		return DEMO_MASK;
	}
};

export const redactDemoResponse = (value: unknown): unknown => {
	if (typeof value === "string") return maskInlineSecrets(value);
	if (Array.isArray(value)) return value.map(redactDemoResponse);
	if (value === null || typeof value !== "object" || value instanceof Date) {
		return value;
	}
	const record = value as Record<string, unknown>;
	const isApiKey = "key" in record && "start" in record && "prefix" in record;
	return Object.fromEntries(
		Object.entries(record).map(([key, field]) => [
			key,
			isSensitiveKey(key) || (isApiKey && key === "start")
				? maskValue(key, field)
				: redactDemoResponse(field),
		]),
	);
};
