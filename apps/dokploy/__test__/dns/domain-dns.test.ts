import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => ({
	db: { query: { domains: {} }, update: vi.fn() },
}));

import {
	findZoneForHost,
	isPublicIPv4,
	planDomainDns,
} from "@dokploy/server/services/domain-dns";
import type { DnsRecord } from "@dokploy/server/utils/dns";
import { isDnsAutomatableHost } from "@dokploy/server/utils/hostname-validation";

const HOST = "app.example.com";
const IP = "203.0.113.10";

const a = (content: string, id = "rec-1", name = HOST): DnsRecord => ({
	id,
	type: "A",
	name,
	content,
	ttl: 300,
});

const plan = (overrides: Partial<Parameters<typeof planDomainDns>[0]>) =>
	planDomainDns({
		host: HOST,
		zoneName: "example.com",
		desiredIp: IP,
		current: null,
		exact: [],
		wildcard: [],
		...overrides,
	});

const managed = (content = IP, recordId: string | null = "rec-1") => ({
	recordId,
	name: HOST,
	type: "A" as const,
	content,
	managed: true,
});

describe("planDomainDns", () => {
	it("creates a record when the name is free", () => {
		expect(plan({}).action).toBe("create");
	});

	it("does nothing when our record already points to the server", () => {
		const result = plan({ current: managed(), exact: [a(IP)] });
		expect(result).toMatchObject({ action: "noop", status: "synced" });
	});

	it("updates our record in place when the server IP changes", () => {
		const result = plan({
			current: managed("198.51.100.1"),
			exact: [a("198.51.100.1")],
		});
		expect(result).toMatchObject({
			action: "update",
			recordId: "rec-1",
			content: IP,
			retargeted: true,
		});
	});

	it("updates the proxy of our record when it changes", () => {
		const result = plan({
			current: managed(),
			exact: [{ ...a(IP), proxied: false }],
			proxied: true,
		});
		expect(result).toMatchObject({
			action: "update",
			content: IP,
			proxied: true,
			retargeted: false,
		});
	});

	it("keeps the proxy and TTL of a record it only adopted", () => {
		const result = plan({
			current: { ...managed("198.51.100.1"), managed: false },
			exact: [{ ...a("198.51.100.1"), proxied: true, ttl: 3600 }],
			proxied: false,
		});
		expect(result).toMatchObject({
			action: "update",
			proxied: true,
			ttl: 3600,
		});
	});

	it("only swaps our value inside a multi-value set", () => {
		const result = plan({
			current: managed("198.51.100.1"),
			exact: [a("198.51.100.1\n198.51.100.2")],
		});
		expect(result).toMatchObject({
			action: "update",
			content: `198.51.100.2\n${IP}`,
		});
	});

	it("does not recreate blindly when our record was replaced by another one", () => {
		const result = plan({
			current: managed("198.51.100.1", "rec-old"),
			exact: [a("198.51.100.9", "rec-new")],
		});
		expect(result).toMatchObject({ action: "conflict" });
	});

	it("reports a conflict when our record was changed by hand", () => {
		const result = plan({
			current: managed("198.51.100.1"),
			exact: [a("5.6.7.8")],
		});
		expect(result).toMatchObject({ action: "conflict", replaceable: true });
	});

	it("never merges the server IP into a set the user repointed", () => {
		const result = plan({
			current: managed("198.51.100.1"),
			exact: [a("5.6.7.8\n5.6.7.9")],
		});
		expect(result.action).toBe("conflict");
	});

	it("takes our record back when asked after a hand edit", () => {
		const result = plan({
			current: managed("198.51.100.1"),
			exact: [a("5.6.7.8")],
			replace: true,
		});
		expect(result).toMatchObject({
			action: "update",
			content: IP,
			record: { managed: true },
		});
	});

	it("accepts a hand edit that already points to the server", () => {
		const result = plan({
			current: managed("198.51.100.1"),
			exact: [a(IP)],
		});
		expect(result).toMatchObject({ action: "noop", status: "synced" });
	});

	it("adopts an existing record that already points to the server without owning it", () => {
		const result = plan({ exact: [a(IP)] });
		expect(result).toMatchObject({
			action: "adopt",
			record: { recordId: "rec-1", managed: false },
		});
	});

	it("adopts without owning a record found after a failed create", () => {
		const result = plan({
			current: managed(IP, null),
			exact: [a(IP)],
		});
		expect(result).toMatchObject({
			action: "adopt",
			record: { managed: false },
		});
	});

	it("claims the record when a previous sync crashed after writing it", () => {
		const result = plan({
			current: managed(IP, null),
			exact: [a(IP)],
			interrupted: true,
		});
		expect(result).toMatchObject({
			action: "adopt",
			record: { managed: true },
		});
	});

	it("never owns a multi-value set it didn't create", () => {
		const result = plan({
			current: managed(IP, null),
			exact: [a(`${IP}\n198.51.100.2`)],
		});
		expect(result).toMatchObject({
			action: "adopt",
			record: { managed: false },
		});
	});

	it("reports a conflict when the host points elsewhere", () => {
		const result = plan({ exact: [a("5.6.7.8")] });
		expect(result).toMatchObject({
			action: "conflict",
			reason: `${HOST} points to 5.6.7.8, not managed by Dokploy`,
		});
	});

	it("replaces a foreign record only when asked", () => {
		const result = plan({ exact: [a("5.6.7.8")], replace: true });
		expect(result).toMatchObject({
			action: "update",
			content: IP,
			record: { managed: true },
		});
	});

	it("refuses to replace when there are several A records", () => {
		const result = plan({
			exact: [a("5.6.7.8", "r1"), a("5.6.7.9", "r2")],
			replace: true,
		});
		expect(result.action).toBe("conflict");
	});

	it("never writes next to a CNAME", () => {
		const result = plan({
			exact: [{ ...a("x.vercel.app"), type: "CNAME" }],
			replace: true,
		});
		expect(result).toMatchObject({
			action: "conflict",
			reason: `A CNAME record already exists for ${HOST}`,
		});
	});

	it("never touches Route53 alias or routing policy sets", () => {
		for (const kind of ["alias", "routing-policy"] as const) {
			const result = plan({
				exact: [{ ...a("lb.aws.com"), kind }],
				replace: true,
			});
			expect(result.action).toBe("conflict");
		}
	});

	it("treats the host as covered when a wildcard already points to the server", () => {
		const result = plan({ wildcard: [a(IP, "w", "*.example.com")] });
		expect(result.action).toBe("covered");
	});

	it("creates a record when the wildcard points elsewhere and warns about the override", () => {
		const result = plan({ wildcard: [a("5.6.7.8", "w", "*.example.com")] });
		expect(result.action).toBe("create");
		expect(result.warnings).toEqual([
			`*.example.com points to 5.6.7.8; the new record overrides it for ${HOST}`,
		]);
	});

	it("ignores the wildcard when the name exists with another type", () => {
		const result = plan({
			exact: [{ ...a('"v=spf1"'), type: "TXT" }],
			wildcard: [a(IP, "w", "*.example.com")],
		});
		expect(result.action).toBe("create");
	});

	it("warns about an existing AAAA record", () => {
		const result = plan({ exact: [{ ...a("2001:db8::1"), type: "AAAA" }] });
		expect(result.action).toBe("create");
		expect(result.warnings[0]).toContain("AAAA");
	});
});

describe("findZoneForHost", () => {
	const zones = [
		{ id: "1", name: "example.com" },
		{ id: "2", name: "sub.example.com" },
		{ id: "3", name: "badexample.com" },
		{ id: "4", name: "private.example.com", servable: false },
	];

	it("picks the most specific zone", () => {
		expect(findZoneForHost(zones, "a.sub.example.com")?.id).toBe("2");
	});

	it("respects label boundaries", () => {
		expect(findZoneForHost(zones, "app.badexample.com")?.id).toBe("3");
		expect(findZoneForHost([zones[0]!], "app.badexample.com")).toBeUndefined();
	});

	it("matches the apex, case and trailing dot", () => {
		expect(findZoneForHost(zones, "Example.COM.")?.id).toBe("1");
	});

	it("skips zones public resolvers never query", () => {
		expect(findZoneForHost(zones, "a.private.example.com")?.id).toBe("1");
	});
});

describe("isPublicIPv4", () => {
	it.each([
		["203.0.113.10", false],
		["198.18.0.1", false],
		["224.0.0.1", false],
		["250.1.1.1", false],
		["45.33.10.10", true],
		["8.8.8.8", true],
		["10.0.0.5", false],
		["172.16.4.1", false],
		["172.32.0.1", true],
		["192.168.1.1", false],
		["100.64.0.1", false],
		["127.0.0.1", false],
		["169.254.1.1", false],
		["2001:db8::1", false],
		["server.example.com", false],
	])("%s -> %s", (ip, expected) => {
		expect(isPublicIPv4(ip)).toBe(expected);
	});
});

describe("isDnsAutomatableHost", () => {
	it.each([
		["app.example.com", true],
		["*.example.com", false],
		["app-1-2-3-4.sslip.io", false],
		["app.traefik.me", false],
	])("%s -> %s", (host, expected) => {
		expect(isDnsAutomatableHost(host)).toBe(expected);
	});
});
