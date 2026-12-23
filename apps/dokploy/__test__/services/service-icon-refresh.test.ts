import { refreshServiceIcon } from "@dokploy/server/services/service-icon";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	source: vi.fn(),
	domain: vi.fn(),
	query: vi.fn(async (_sql: string, _args: unknown[]) => ({ rows: [["web"]] })),
	wait: vi.fn(),
}));
vi.mock("node:timers/promises", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:timers/promises")>()),
	setTimeout: mocks.wait,
}));
vi.mock("@dokploy/server/db", async () => {
	const { drizzle } = await import("drizzle-orm/pg-proxy");
	return { db: drizzle(mocks.query) };
});
vi.mock("@dokploy/server/utils/service-icon/source", () => ({
	serviceCheckout: (service: { sourceType: string }) =>
		service.sourceType === "git" ? {} : null,
	findSourceIcon: mocks.source,
}));
vi.mock("@dokploy/server/utils/service-icon/domain", () => ({
	findDomainIcon: mocks.domain,
}));

type Service = Parameters<typeof refreshServiceIcon>[0];
const service = {
	applicationId: "web",
	appName: "frontend",
	sourceType: "git",
	domains: [{ enabled: true, domainType: "application" }],
	deployments: [],
	icon: "manual",
	autoIcon: "cached",
} as unknown as Service;

describe("service favicon refresh", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.source.mockResolvedValue(null);
		mocks.domain.mockResolvedValue(null);
	});

	it("persists the repository icon without contacting the domain or overwriting a manual choice", async () => {
		mocks.source.mockResolvedValue("detected");
		expect(await refreshServiceIcon(service, "build")).toBe("found");
		expect(mocks.domain).not.toHaveBeenCalled();
		const [sql, params] = mocks.query.mock.calls[0]!;
		expect(sql).toContain('update "application" set "autoIcon"');
		expect(params).toContain("detected");
		expect(params).toContain("build");
		expect(params).not.toContain("manual");
	});

	it("retries a starting Compose service and keeps its template logo intact", async () => {
		mocks.domain.mockResolvedValueOnce(undefined).mockResolvedValueOnce("site");
		const compose = {
			composeId: "stack",
			sourceType: "raw",
			icon: "template",
			domains: [{ enabled: true, domainType: "compose" }],
		} as unknown as Service;
		expect(await refreshServiceIcon(compose, "build")).toBe("found");
		expect(mocks.source).not.toHaveBeenCalled();
		expect(mocks.domain).toHaveBeenCalledTimes(2);
		const [sql, params] = mocks.query.mock.calls[0]!;
		expect(sql).toContain('update "compose" set "autoIcon"');
		expect(params).toContain("site");
		expect(params).not.toContain("template");
	});

	it("keeps a cached logo during transient errors but clears it on a confirmed miss", async () => {
		mocks.source.mockRejectedValueOnce(new Error("SSH unavailable"));
		expect(await refreshServiceIcon(service)).toBe("unavailable");
		mocks.domain.mockResolvedValueOnce(undefined);
		expect(await refreshServiceIcon(service)).toBe("unavailable");
		expect(mocks.query).not.toHaveBeenCalled();
		expect(await refreshServiceIcon(service)).toBe("missing");
		expect(mocks.query.mock.calls[0]?.[1][0]).toBeNull();
		expect(mocks.wait).not.toHaveBeenCalled();
	});

	it("reports a refresh that a newer deployment superseded", async () => {
		mocks.source.mockResolvedValueOnce("detected");
		mocks.query.mockResolvedValueOnce({ rows: [] });
		expect(await refreshServiceIcon(service)).toBe("unavailable");
	});

	it("isolates persistence errors from the deployment", async () => {
		vi.spyOn(console, "warn").mockImplementationOnce(() => {});
		mocks.source.mockResolvedValueOnce("detected");
		mocks.query.mockRejectedValueOnce(new Error("offline"));
		await expect(refreshServiceIcon(service, "build")).resolves.toBe(
			"unavailable",
		);
	});
});
