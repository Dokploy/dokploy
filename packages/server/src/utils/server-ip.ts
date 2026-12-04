const IPV4_SEGMENT_REGEX = /^(0|[1-9]\d{0,2})$/;
const HEX_SEGMENT_REGEX = /^[0-9a-f]{1,4}$/i;

type IPv4Octets = [number, number, number, number];

const parseIPv4 = (value: string): IPv4Octets | null => {
	const parts = value.split(".");
	if (parts.length !== 4) {
		return null;
	}

	const octets: number[] = [];
	for (const part of parts) {
		if (!IPV4_SEGMENT_REGEX.test(part)) {
			return null;
		}
		const octet = Number(part);
		if (octet > 255) {
			return null;
		}
		octets.push(octet);
	}

	return octets as IPv4Octets;
};

const isPrivateOrLocalIPv4 = ([a, b]: IPv4Octets): boolean => {
	if (a === 0 || a === 10 || a === 127 || a >= 224) {
		return true;
	}
	if (a === 100 && b >= 64 && b <= 127) {
		return true;
	}
	if (a === 169 && b === 254) {
		return true;
	}
	if (a === 172 && b >= 16 && b <= 31) {
		return true;
	}
	if (a === 192 && b === 168) {
		return true;
	}
	return false;
};

const parseHextets = (parts: string[]): number[] | null => {
	const result: number[] = [];
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (!part) {
			return null;
		}
		if (part.includes(".") && i === parts.length - 1) {
			const ipv4 = parseIPv4(part);
			if (!ipv4) {
				return null;
			}
			result.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
			continue;
		}
		if (!HEX_SEGMENT_REGEX.test(part)) {
			return null;
		}
		result.push(Number.parseInt(part, 16));
	}
	return result;
};

const parseIPv6 = (value: string): number[] | null => {
	const withoutZone = value.split("%")[0] ?? "";
	const doubleColonIndex = withoutZone.indexOf("::");
	if (doubleColonIndex === -1) {
		const hextets = parseHextets(withoutZone.split(":"));
		return hextets && hextets.length === 8 ? hextets : null;
	}

	if (withoutZone.indexOf("::", doubleColonIndex + 2) !== -1) {
		return null;
	}

	const leftRaw = withoutZone.slice(0, doubleColonIndex);
	const rightRaw = withoutZone.slice(doubleColonIndex + 2);
	const left = leftRaw ? parseHextets(leftRaw.split(":")) : [];
	const right = rightRaw ? parseHextets(rightRaw.split(":")) : [];
	if (!left || !right) {
		return null;
	}

	const missing = 8 - (left.length + right.length);
	if (missing < 1) {
		return null;
	}

	return [...left, ...new Array<number>(missing).fill(0), ...right];
};

const isPrivateOrLocalIPv6 = (hextets: number[]): boolean => {
	const h0 = hextets[0] ?? 0;
	const isAllZerosPrefix = hextets.slice(0, 7).every((value) => value === 0);
	const h7 = hextets[7] ?? 0;

	if (isAllZerosPrefix && (h7 === 0 || h7 === 1)) {
		return true;
	}

	const isIPv4Mapped =
		hextets.slice(0, 5).every((value) => value === 0) && hextets[5] === 0xffff;
	if (isIPv4Mapped) {
		const h6 = hextets[6] ?? 0;
		return isPrivateOrLocalIPv4([h6 >> 8, h6 & 0xff, h7 >> 8, h7 & 0xff]);
	}

	if ((h0 & 0xfe00) === 0xfc00 || (h0 & 0xffc0) === 0xfe80) {
		return true;
	}
	if ((h0 & 0xff00) === 0xff00) {
		return true;
	}

	return false;
};

/**
 * Returns `true` when `value` parses as an IPv4 or IPv6 address outside
 * private, loopback, link-local, CGNAT, and reserved ranges.
 */
export const isPublicRoutableIp = (value: string): boolean => {
	const trimmed = value.trim();
	if (!trimmed) {
		return false;
	}

	const ipv4 = parseIPv4(trimmed);
	if (ipv4) {
		return !isPrivateOrLocalIPv4(ipv4);
	}

	const ipv6 = parseIPv6(trimmed);
	if (ipv6) {
		return !isPrivateOrLocalIPv6(ipv6);
	}

	return false;
};

/**
 * Returns `true` when `value` parses as a valid IPv6 literal.
 */
export const isIPv6Address = (value: string): boolean => {
	const trimmed = value.trim();
	return trimmed.length > 0 && parseIPv6(trimmed) !== null;
};

export interface ResolveServerIpOptions {
	remoteIp?: string | null;
	storedIp?: string | null;
	publicIp?: string | null;
	autoSync?: boolean;
}

/**
 * Resolves the effective server IP for external connection URLs and helpers.
 * Remote server IPs always take precedence; when auto-sync is enabled for a
 * local panel server, a live public IP replaces an empty or stale stored public
 * IP of compatible family while private/VPN/custom/explicit overrides are kept.
 */
export const resolveEffectiveServerIp = ({
	remoteIp,
	storedIp,
	publicIp,
	autoSync = true,
}: ResolveServerIpOptions): string => {
	const remote = remoteIp?.trim();
	if (remote) {
		return remote;
	}

	const stored = storedIp?.trim() || "";
	const livePublic = publicIp?.trim() || "";

	if (!stored) {
		return livePublic;
	}

	if (!autoSync || !isPublicRoutableIp(stored)) {
		return stored;
	}

	if (livePublic && isIPv6Address(stored) && !isIPv6Address(livePublic)) {
		return stored;
	}

	return livePublic || stored;
};
