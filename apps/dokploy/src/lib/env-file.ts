export interface EnvVariable {
	id: number;
	key: string;
	value: string;
	/** Indentation and `export` before the name. */
	lead: string;
	separator: string;
	/** The value as written, including its quotes. */
	rawValue: string;
	/** Inline comment and line break after the value. */
	trail: string;
	/** The typed value can't be written in a .env file, so rawValue still holds the previous one. */
	unsupported?: boolean;
}

/** Strings are the text between variables: comments, blank lines and anything dotenv ignores. */
export type EnvPart = EnvVariable | string;

// dotenv's own pattern with extra groups, so the list shows exactly what the server will read.
const LINE =
	/^(\s*(?:export\s+)?)([\w.-]+)(\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?(\s*(?:#.*)?)$/gm;

const QUOTES = ['"', "'", "`"];

let nextId = 0;

const decodeValue = (raw: string) => {
	const trimmed = raw.trim();
	const value = trimmed.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
	return trimmed.startsWith('"')
		? value.replace(/\\n/g, "\n").replace(/\\r/g, "\r")
		: value;
};

export const isVariable = (part: EnvPart): part is EnvVariable =>
	typeof part !== "string";

export const createVariable = (key = "", rawValue = ""): EnvVariable => ({
	id: nextId++,
	key,
	value: decodeValue(rawValue),
	lead: "",
	separator: "=",
	rawValue,
	trail: "",
});

export const parseEnv = (env: string): EnvPart[] => {
	const text = env.replace(/\r\n?/g, "\n");
	const parts: EnvPart[] = [];
	let position = 0;
	for (const match of text.matchAll(LINE)) {
		const [line, lead = "", key = "", separator = "", raw = "", trail = ""] =
			match;
		// The pattern also swallows blank lines and comments around the variable.
		const leadStart = lead.lastIndexOf("\n") + 1;
		const trailEnd = trail.includes("\n")
			? trail.indexOf("\n") + 1
			: trail.length;
		const end = match.index + line.length - trail.length + trailEnd;
		const lineBreak = !trail.includes("\n") && text[end] === "\n" ? "\n" : "";
		const before = text.slice(position, match.index + leadStart);
		if (before) parts.push(before);
		parts.push({
			...createVariable(key, raw),
			lead: lead.slice(leadStart),
			separator,
			trail: trail.slice(0, trailEnd) + lineBreak,
		});
		position = end + lineBreak.length;
	}
	if (position < text.length) parts.push(text.slice(position));
	return parts;
};

export const stringifyEnv = (parts: EnvPart[]) =>
	parts.reduce<string>((text, part) => {
		if (!isVariable(part)) return text + part;
		if (!part.key) return text;
		const lineBreak = text && !text.endsWith("\n") ? "\n" : "";
		return `${text}${lineBreak}${part.lead}${part.key}${part.separator}${part.rawValue}${part.trail}`;
	}, "");

const encodeValue = (value: string, previousRaw: string) => {
	const previousQuote = QUOTES.find((q) => previousRaw.trim().startsWith(q));
	return [previousQuote ?? "", "", ...QUOTES]
		.map((quote) => `${quote}${value}${quote}`)
		.find((raw) => {
			const [parsed, ...rest] = parseEnv(`KEY=${raw}`);
			return (
				parsed !== undefined &&
				isVariable(parsed) &&
				rest.length === 0 &&
				parsed.trail === "" &&
				parsed.value === value
			);
		});
};

export const setValue = (variable: EnvVariable, value: string): EnvVariable => {
	if (value === variable.value) return variable;
	const rawValue = encodeValue(value, variable.rawValue);
	return rawValue === undefined
		? { ...variable, value, unsupported: true }
		: { ...variable, value, rawValue, unsupported: false };
};

/** Existing variables get the pasted value in place, new ones go at the end. */
export const mergeEnv = (parts: EnvPart[], pasted: string) => {
	const merged = [...parts];
	let added = 0;
	let updated = 0;
	for (const variable of parseEnv(pasted).filter(isVariable)) {
		// The last one with a name is the one dotenv uses.
		const index = merged
			.map((part) => (isVariable(part) ? part.key : undefined))
			.lastIndexOf(variable.key);
		const existing = merged[index];
		if (existing !== undefined && isVariable(existing)) {
			merged[index] = {
				...existing,
				value: variable.value,
				rawValue: variable.rawValue,
				unsupported: false,
			};
			updated++;
		} else {
			merged.push(createVariable(variable.key, variable.rawValue));
			added++;
		}
	}
	return { parts: merged, added, updated };
};
