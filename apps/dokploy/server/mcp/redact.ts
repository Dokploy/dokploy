export const REDACTED = "[REDACTED]";

const ENV_KEYS = ["env", "buildargs", "buildsecrets"];
const SECRET_KEYS = [
	"password",
	"token",
	"secret",
	"apikey",
	"accesskey",
	"licensekey",
	"privatekey",
	"privatekeypass",
	"sshkey",
	"dockerauth",
	"content",
];

const endsWithAny = (key: string, suffixes: string[]) =>
	suffixes.some((suffix) => key.toLowerCase().endsWith(suffix));

const ENV_ENTRY =
	/^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*(?:'(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^\r\n]*)[^\r\n]*$/gm;

const redactEnv = (env: string) =>
	[...env.matchAll(ENV_ENTRY)]
		.map(([, key]) => `${key}=${REDACTED}`)
		.join("\n");

export const redactUrlCredentials = (value: string) =>
	value.replace(/(:\/\/)[^/\s@]+@/g, `$1${REDACTED}@`);

/** Tool results end up in a third-party model, so secret values are left out. */
export const redactSecrets = (value: unknown, key = ""): unknown => {
	if (value === null || value === undefined || value === "") return value;
	if (typeof value === "string" && endsWithAny(key, ENV_KEYS)) {
		return redactEnv(value);
	}
	if (endsWithAny(key, SECRET_KEYS)) return REDACTED;
	if (typeof value === "string") {
		// Editing a compose file means sending all of it back, so it stays intact.
		return key === "composeFile" ? value : redactUrlCredentials(value);
	}
	if (Array.isArray(value)) return value.map((item) => redactSecrets(item));
	if (typeof value !== "object" || value instanceof Date) return value;
	return Object.fromEntries(
		Object.entries(value).map(([name, item]) => [
			name,
			redactSecrets(item, name),
		]),
	);
};

const formatEnvValue = (key: string, value: string) => {
	if (!/[\r\n#]|^[\s'"`]|\s$/.test(value)) return value;
	const quote = ["'", '"'].find((mark) => !value.includes(mark));
	if (!quote) {
		throw new Error(
			`${key} mixes both kinds of quotes with line breaks or #. Set it in Dokploy instead.`,
		);
	}
	return `${quote}${value}${quote}`;
};

/** Changes only the given variables and keeps the rest, comments included. */
export const mergeEnv = (
	env: string | null | undefined,
	set: Record<string, string>,
	unset: string[],
) => {
	const pending = new Map(Object.entries(set));
	const removed = new Set(unset);
	const merged = (env ?? "").replace(ENV_ENTRY, (entry, key: string) => {
		if (removed.has(key)) return "";
		const value = set[key];
		if (value === undefined || !Object.hasOwn(set, key)) return entry;
		pending.delete(key);
		return `${key}=${formatEnvValue(key, value)}`;
	});
	const added = [...pending].map(
		([key, value]) => `${key}=${formatEnvValue(key, value)}`,
	);
	return [merged.trimEnd(), ...added].filter(Boolean).join("\n");
};
