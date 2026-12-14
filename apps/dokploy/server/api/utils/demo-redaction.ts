// These fields can contain credentials or user-supplied configuration. Clear
// the whole value because secrets in a command or config have no fixed syntax.
const SENSITIVE_FIELD =
	/password|passphrase|secret|token|credential|authorization|cookie|^key$|(?:api|access|private|encryption|license|user)key$|backupcodes|^otp$|env$|envvariables|envvars|buildargs|^args$|^cmd$|command$|^script$|composefile|dockerfile|^content$|^headers$|^config$|^(?:oidc|saml|extra|update|rollback).*config(?:swarm)?$|additionalflags|webhookurl|urlcallback|connectionstring|dsn|^metadata$|^errormessage$|labels$/i;
const IDENTIFIER = /(?:ids?|tokenExpiresAt)$/i;

export const redactDemoResponse = (value: unknown): unknown => {
	if (typeof value === "string") {
		if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(value)) return "";
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
			try {
				const url = new URL(value);
				if (url.username || url.password || url.search || url.hash) {
					url.username = "";
					url.password = "";
					url.search = "";
					url.hash = "";
					return url.toString();
				}
			} catch {
				return "";
			}
		}
		return value;
	}
	if (Array.isArray(value)) return value.map(redactDemoResponse);
	if (value === null || typeof value !== "object" || value instanceof Date) {
		return value;
	}

	return Object.fromEntries(
		Object.entries(value).map(([key, field]) => {
			if (
				field == null ||
				!SENSITIVE_FIELD.test(key.replace(/[-_]/g, "")) ||
				IDENTIFIER.test(key)
			) {
				return [key, redactDemoResponse(field)];
			}
			if (typeof field === "string") return [key, ""];
			if (Array.isArray(field)) return [key, []];
			if (typeof field === "object") return [key, {}];
			return [key, field];
		}),
	);
};
