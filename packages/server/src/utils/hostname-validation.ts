// Valid hostname per RFC 1123: labels of letters, digits and hyphens
// (no leading/trailing hyphen), optionally separated by dots. Underscores are rejected
// because Let's Encrypt refuses to issue certificates for them.
const HOSTNAME_LABEL = "[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?";

export const VALID_HOSTNAME_REGEX = new RegExp(
	`^(?:${HOSTNAME_LABEL}\\.)*${HOSTNAME_LABEL}$`,
);

// Every hostname a domain field accepts: a plain hostname, or a single leading
// "*." in front of a host with at least two labels. That is what Traefik's Host
// matcher routes since v3.7.0 and what ACME can certify; "*.com",
// "**.example.com" and "app.*.example.com" stay invalid.
export const VALID_DOMAIN_HOSTNAME_REGEX = new RegExp(
	`^(?:\\*\\.(?:${HOSTNAME_LABEL}\\.)+)?(?:${HOSTNAME_LABEL}\\.)*${HOSTNAME_LABEL}$`,
);

export const isWildcardHostname = (host: string): boolean =>
	host.startsWith("*.");

export const INVALID_HOSTNAME_MESSAGE =
	"Invalid domain name. Use only letters, numbers, hyphens and dots (e.g. example.com). Underscores are not allowed.";

export const INVALID_DOMAIN_HOSTNAME_MESSAGE = `${INVALID_HOSTNAME_MESSAGE} A wildcard ("*.example.com") is allowed as the leftmost label.`;

export const WILDCARD_CERTIFICATE_MESSAGE =
	"A wildcard domain needs a DNS-01 certificate resolver. The built-in Let's Encrypt resolver uses HTTP-01, which cannot issue a wildcard certificate. Add a DNS challenge resolver under Settings > Servers > Update Traefik Environment, then select it as the custom certificate resolver.";
