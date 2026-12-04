import {
	isPublicRoutableIp,
	resolveEffectiveServerIp,
} from "@dokploy/server/utils/server-ip";
import { describe, expect, test } from "vitest";

describe("isPublicRoutableIp", () => {
	test("identifies public IPv4 and IPv6 addresses", () => {
		expect(isPublicRoutableIp("203.0.113.10")).toBe(true);
		expect(isPublicRoutableIp("198.51.100.42")).toBe(true);
		expect(isPublicRoutableIp("172.15.255.1")).toBe(true);
		expect(isPublicRoutableIp("100.63.255.254")).toBe(true);
		expect(isPublicRoutableIp("2001:4860:4860::8888")).toBe(true);
		expect(isPublicRoutableIp("::ffff:203.0.113.10")).toBe(true);
	});

	test("identifies private, loopback, link-local, CGNAT, and invalid values as non-public", () => {
		expect(isPublicRoutableIp("")).toBe(false);
		expect(isPublicRoutableIp("10.0.0.5")).toBe(false);
		expect(isPublicRoutableIp("172.16.0.10")).toBe(false);
		expect(isPublicRoutableIp("172.31.255.254")).toBe(false);
		expect(isPublicRoutableIp("192.168.1.50")).toBe(false);
		expect(isPublicRoutableIp("100.64.0.1")).toBe(false);
		expect(isPublicRoutableIp("100.127.255.254")).toBe(false);
		expect(isPublicRoutableIp("127.0.0.1")).toBe(false);
		expect(isPublicRoutableIp("169.254.169.254")).toBe(false);
		expect(isPublicRoutableIp("::1")).toBe(false);
		expect(isPublicRoutableIp("fe80::1")).toBe(false);
		expect(isPublicRoutableIp("fe80::1%eth0")).toBe(false);
		expect(isPublicRoutableIp("fd7a:115c:a1e0::1")).toBe(false);
		expect(isPublicRoutableIp("::ffff:192.168.1.10")).toBe(false);
		expect(isPublicRoutableIp("db.internal.corp")).toBe(false);
		expect(isPublicRoutableIp("256.0.0.1")).toBe(false);
	});
});

describe("resolveEffectiveServerIp", () => {
	test("prefers the remote server address when present", () => {
		expect(
			resolveEffectiveServerIp({
				remoteIp: " 198.51.100.5 ",
				storedIp: "203.0.113.1",
				publicIp: "203.0.113.2",
			}),
		).toBe("198.51.100.5");
	});

	test("replaces a stale stored public IP with the live public IP", () => {
		expect(
			resolveEffectiveServerIp({
				storedIp: "203.0.113.10",
				publicIp: "203.0.113.99",
			}),
		).toBe("203.0.113.99");

		expect(
			resolveEffectiveServerIp({
				storedIp: "2001:4860:4860::8888",
				publicIp: "2606:4700:4700::1111",
			}),
		).toBe("2606:4700:4700::1111");
	});

	test("uses the live public IP when stored serverIp is missing or blank", () => {
		expect(
			resolveEffectiveServerIp({
				storedIp: "",
				publicIp: "203.0.113.25",
			}),
		).toBe("203.0.113.25");

		expect(
			resolveEffectiveServerIp({
				storedIp: null,
				publicIp: "203.0.113.25",
			}),
		).toBe("203.0.113.25");
	});

	test("falls back to stored public IP when live lookup fails", () => {
		expect(
			resolveEffectiveServerIp({
				storedIp: "203.0.113.10",
				publicIp: null,
			}),
		).toBe("203.0.113.10");
	});

	test("preserves explicit public IP overrides when autoSync is disabled", () => {
		expect(
			resolveEffectiveServerIp({
				storedIp: "198.51.100.2",
				publicIp: "198.51.100.1",
				autoSync: false,
			}),
		).toBe("198.51.100.2");

		expect(
			resolveEffectiveServerIp({
				storedIp: "2001:4860:4860::8888",
				publicIp: "203.0.113.99",
				autoSync: false,
			}),
		).toBe("2001:4860:4860::8888");
	});

	test("does not downgrade an explicit public IPv6 address to an IPv4 address", () => {
		expect(
			resolveEffectiveServerIp({
				storedIp: "2001:4860:4860::8888",
				publicIp: "203.0.113.99",
			}),
		).toBe("2001:4860:4860::8888");
	});

	test("preserves intentionally configured private, VPN, loopback, or custom hostnames", () => {
		for (const privateOrCustom of [
			"192.168.1.50",
			"10.0.0.8",
			"172.20.0.5",
			"100.64.10.20",
			"127.0.0.1",
			"fd7a:115c:a1e0::1",
			"db.internal.corp",
		]) {
			expect(
				resolveEffectiveServerIp({
					storedIp: privateOrCustom,
					publicIp: "203.0.113.99",
				}),
			).toBe(privateOrCustom);
		}
	});
});
