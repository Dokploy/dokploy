import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import type { Domain } from "@dokploy/server/services/domain";
import { Agent, fetch } from "undici";
import { VALID_HOSTNAME_REGEX } from "../hostname-validation";
import {
	iconHrefs,
	MAX_ICON_BYTES,
	MAX_SOURCE_BYTES,
	toIconDataUrl,
} from "./image";

type IconDomain = Pick<
	Domain,
	"host" | "path" | "https" | "enabled" | "domainType"
>;

// Even on self-hosted instances, discovering an icon must never contact an
// internal service. Restrict IPv6 to global unicast and exclude special uses.
const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");
const reserved = new BlockList();
for (const [network, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["168.63.129.16", 32],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const) {
	reserved.addSubnet(network, prefix);
}
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
reserved.addSubnet("3fff::", 20, "ipv6");

const isPublic = (address: string) =>
	isIP(address) === 4
		? !reserved.check(address)
		: globalIPv6.check(address, "ipv6") && !reserved.check(address, "ipv6");

// Check DNS answers at connection time so the socket uses the validated IPs.
export const lookupIconHost: LookupFunction = (host, options, callback) => {
	lookup(host, { ...options, all: true }, (error, addresses) => {
		if (error) return callback(error, "");
		const first = addresses[0];
		if (!first || addresses.some(({ address }) => !isPublic(address))) {
			return callback(new Error("Expected a public service domain"), "");
		}
		if (options.all) return callback(null, addresses);
		callback(null, first.address, first.family);
	});
};

const dispatcher = new Agent({ connect: { lookup: lookupIconHost } });

async function firstChunk(response: Awaited<ReturnType<typeof fetch>>) {
	const reader = response.body?.getReader();
	const chunk = await reader?.read().catch(() => undefined);
	reader?.releaseLock();
	return chunk?.value ? Buffer.from(chunk.value).toString("utf8", 0, 64) : "";
}

async function readUrl(url: URL, signal: AbortSignal, html = false) {
	const response = await fetch(url, {
		dispatcher,
		redirect: "error",
		signal,
	});
	if (!response.ok || !response.body) {
		// Traefik answers with its own plain 404 until a starting container's
		// router exists; an app's 404 or 401 is a real answer.
		const routerMissing =
			html &&
			response.status === 404 &&
			(await firstChunk(response)) === "404 page not found\n";
		await response.body?.cancel().catch(() => {});
		if (
			routerMissing ||
			response.status >= 500 ||
			response.status === 429 ||
			response.status === 408
		) {
			throw new Error("Service not ready");
		}
		return null;
	}

	const limit = html ? MAX_SOURCE_BYTES : MAX_ICON_BYTES;
	const chunks: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of response.body) {
		if (total + chunk.length > limit) {
			if (!html) return null;
			chunks.push(chunk.subarray(0, limit - total));
			break;
		}
		chunks.push(chunk);
		total += chunk.length;
		if (html && total === limit) break;
	}
	return Buffer.concat(chunks);
}

function servicePage({ host, path, https, enabled, domainType }: IconDomain) {
	if (
		!enabled ||
		domainType === "preview" ||
		!host.includes(".") ||
		host.toLowerCase() === "metadata.goog" ||
		!VALID_HOSTNAME_REGEX.test(host) ||
		/\.(?:localhost|internal|local)$/i.test(host)
	) {
		return null;
	}
	const url = URL.parse(`${https ? "https" : "http"}://${host}`);
	// Literal IPs bypass the DNS lookup on the dispatcher.
	if (!url || isIP(url.hostname)) return null;
	url.pathname = path || "/";
	if (!url.pathname.endsWith("/")) url.pathname += "/";
	return url;
}

/** Undefined means a service may still be starting. Null is a completed miss. */
export async function findDomainIcon(
	domains: readonly IconDomain[],
	signal: AbortSignal,
): Promise<string | null | undefined> {
	const deadline = AbortSignal.any([signal, AbortSignal.timeout(4_000)]);
	let failed = false;
	const read = (url: URL, html = false) =>
		readUrl(url, deadline, html).catch(() => {
			failed = true;
			return null;
		});
	const pages = domains
		.map(servicePage)
		.filter((page) => page !== null)
		.sort(
			(a, b) =>
				Number(b.protocol === "https:") - Number(a.protocol === "https:"),
		);

	for (const page of pages.slice(0, 2)) {
		if (deadline.aborted) return undefined;
		const html = await read(page, true);
		const candidates = new Set<string>();
		for (const href of html ? iconHrefs(html.toString("utf8")) : []) {
			const icon = URL.parse(href, page.href);
			if (
				!icon ||
				icon.origin !== page.origin ||
				icon.protocol !== page.protocol ||
				icon.username ||
				icon.password
			)
				continue;
			candidates.add(icon.href);
			if (candidates.size === 2) break;
		}
		candidates.add(new URL("favicon.ico", page).href);
		candidates.add(new URL("/favicon.ico", page).href);
		for (const href of candidates) {
			if (deadline.aborted) return undefined;
			const bytes = await read(new URL(href));
			const icon = bytes && toIconDataUrl(bytes);
			if (icon) return icon;
		}
	}
	return failed ? undefined : null;
}
