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

/**
 * Whether the text reads back as exactly these variables. A quote on one line can pair up with a
 * quote on another and swallow everything in between, so a value can't be checked on its own.
 */
export const isIntact = (parts: EnvPart[]) => {
	const named = parts.map((part) =>
		isVariable(part) && !part.key ? { ...part, key: "_" } : part,
	);
	const expected = named.filter(isVariable);
	const actual = parseEnv(stringifyEnv(named)).filter(isVariable);
	return (
		actual.length === expected.length &&
		actual.every(
			({ key, value }, index) =>
				key === expected[index]?.key &&
				value === decodeValue(expected[index].rawValue),
		)
	);
};

/** Tries `preferredRaw` first, then the current quotes, no quotes and the other quotes. */
const writeValue = (
	parts: EnvPart[],
	variable: EnvVariable,
	value: string,
	preferredRaw?: string,
) => {
	const replace = (next: EnvVariable) =>
		parts.map((part) => (part === variable ? next : part));
	const currentQuote =
		QUOTES.find((quote) => variable.rawValue.trim().startsWith(quote)) ?? "";
	const candidates = [currentQuote, "", ...QUOTES].map(
		(quote) => `${quote}${value}${quote}`,
	);
	if (preferredRaw !== undefined) candidates.unshift(preferredRaw);
	for (const rawValue of candidates) {
		if (decodeValue(rawValue) !== value) continue;
		const next = replace({ ...variable, value, rawValue, unsupported: false });
		if (isIntact(next)) return next;
	}
	return replace({ ...variable, value, unsupported: true });
};

export const setValue = (
	parts: EnvPart[],
	variable: EnvVariable,
	value: string,
) => (value === variable.value ? parts : writeValue(parts, variable, value));

/** Existing variables get the pasted value in place, new ones go at the end. */
export const mergeEnv = (parts: EnvPart[], pasted: string) => {
	let merged = parts;
	let added = 0;
	let updated = 0;
	for (const { key, value, rawValue } of parseEnv(pasted).filter(isVariable)) {
		// The last one with a name is the one dotenv uses.
		let target = merged
			.filter(isVariable)
			.reverse()
			.find((part) => part.key === key);
		if (target) {
			updated++;
		} else {
			target = createVariable(key);
			merged = [...merged, target];
			added++;
		}
		merged = writeValue(merged, target, value, rawValue);
	}
	return { parts: merged, added, updated };
};
