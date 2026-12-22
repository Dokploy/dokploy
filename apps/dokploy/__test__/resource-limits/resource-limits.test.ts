import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	profile: null as null | { name: string; limits: Record<string, unknown> },
	licensed: true,
	canOverride: false,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			server: {
				findFirst: async () =>
					mocks.profile ? { resourceLimitProfile: mocks.profile } : undefined,
			},
			resourceLimitProfile: { findFirst: async () => mocks.profile },
		},
	},
}));
vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: async () => mocks.licensed,
}));
vi.mock("@dokploy/server/services/permission", () => ({
	hasPermission: async () => mocks.canOverride,
	checkPermission: async () => undefined,
}));

import {
	applyProfileLimits,
	assertComposeCommandAllowed,
	assertResourceLimitsWrite,
	computeContainerUpdate,
	computeSwarmResources,
	readContainerLimits,
	resolveEffectiveResources,
} from "@dokploy/server/services/resource-limit-profile";

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;
const CPU = 1e9;

const ctx = {
	user: { id: "u" },
	session: { activeOrganizationId: "org" },
};

beforeEach(() => {
	mocks.profile = null;
	mocks.licensed = true;
	mocks.canOverride = false;
});

describe("applyProfileLimits", () => {
	const caps = { memoryLimit: String(GB), cpuLimit: String(CPU) };

	it("keeps values when there is no profile", () => {
		const { resources } = applyProfileLimits(
			{ memoryLimit: String(4 * GB) },
			undefined,
			false,
			"",
		);
		expect(resources.memoryLimit).toBe(String(4 * GB));
		expect(resources.cpuLimit).toBeNull();
	});

	it("fills empty fields with the profile default", () => {
		const { resources, adjustments } = applyProfileLimits(
			{},
			caps,
			false,
			"XL",
		);
		expect(resources.memoryLimit).toBe(String(GB));
		expect(resources.cpuLimit).toBe(String(CPU));
		expect(adjustments).toEqual([]);
	});

	it("caps values above the profile and reports it", () => {
		const { resources, adjustments } = applyProfileLimits(
			{ memoryLimit: String(4 * GB) },
			caps,
			false,
			"XL",
		);
		expect(resources.memoryLimit).toBe(String(GB));
		expect(adjustments).toEqual([
			'Memory limit capped to 1 GB by resource profile "XL"',
		]);
	});

	it("keeps lower values", () => {
		const { resources } = applyProfileLimits(
			{ memoryLimit: String(512 * MB) },
			caps,
			false,
			"XL",
		);
		expect(resources.memoryLimit).toBe(String(512 * MB));
	});

	it("respects values above the profile with override, still filling defaults", () => {
		const { resources } = applyProfileLimits(
			{ memoryLimit: String(4 * GB) },
			caps,
			true,
			"XL",
		);
		expect(resources.memoryLimit).toBe(String(4 * GB));
		expect(resources.cpuLimit).toBe(String(CPU));
	});

	it("treats unparseable values as empty", () => {
		const { resources } = applyProfileLimits(
			{ memoryLimit: "lots", cpuLimit: "0" },
			caps,
			false,
			"XL",
		);
		expect(resources.memoryLimit).toBe(String(GB));
		expect(resources.cpuLimit).toBe(String(CPU));
	});

	it("never leaves a reservation above the limit", () => {
		const { resources } = applyProfileLimits(
			{ memoryReservation: String(2 * GB) },
			caps,
			false,
			"XL",
		);
		expect(resources.memoryReservation).toBe(String(GB));
	});
});

describe("resolveEffectiveResources", () => {
	const input = {
		organizationId: "org",
		serverId: null,
		serviceType: "postgres" as const,
		values: { memoryLimit: String(4 * GB) },
		override: false,
	};

	it("ignores profiles without a license", async () => {
		mocks.profile = {
			name: "XL",
			limits: { postgres: { memoryLimit: String(GB) } },
		};
		mocks.licensed = false;
		const { resources } = await resolveEffectiveResources(input);
		expect(resources.memoryLimit).toBe(String(4 * GB));
	});

	it("ignores service types the profile does not set", async () => {
		mocks.profile = {
			name: "XL",
			limits: { redis: { memoryLimit: String(GB) } },
		};
		const { resources } = await resolveEffectiveResources(input);
		expect(resources.memoryLimit).toBe(String(4 * GB));
	});

	it("applies the profile of the server", async () => {
		mocks.profile = {
			name: "XL",
			limits: { postgres: { memoryLimit: String(GB) } },
		};
		const { resources } = await resolveEffectiveResources({
			...input,
			serverId: "srv",
		});
		expect(resources.memoryLimit).toBe(String(GB));
	});
});

describe("assertResourceLimitsWrite", () => {
	const current = {
		serverId: null,
		resourceLimitsOverride: false,
		memoryLimit: String(4 * GB),
		cpuLimit: null,
	};

	beforeEach(() => {
		mocks.profile = {
			name: "XL",
			limits: { postgres: { memoryLimit: String(GB) } },
		};
	});

	it("rejects a member raising a limit above the profile", async () => {
		await expect(
			assertResourceLimitsWrite(
				ctx,
				"postgres",
				{ ...current, memoryLimit: null },
				{
					memoryLimit: String(2 * GB),
				},
			),
		).rejects.toThrow(/exceeds the maximum allowed.*XL: 1 GB/);
	});

	it("lets a member lower a limit", async () => {
		await expect(
			assertResourceLimitsWrite(ctx, "postgres", current, {
				memoryLimit: String(512 * MB),
			}),
		).resolves.toBeUndefined();
	});

	it("does not trip over an unchanged legacy value", async () => {
		await expect(
			assertResourceLimitsWrite(ctx, "postgres", current, {
				memoryLimit: String(4 * GB),
				cpuLimit: "",
			}),
		).resolves.toBeUndefined();
	});

	it("locks services with an override for members", async () => {
		await expect(
			assertResourceLimitsWrite(
				ctx,
				"postgres",
				{ ...current, resourceLimitsOverride: true },
				{ memoryLimit: String(512 * MB) },
			),
		).rejects.toThrow(/set by an administrator/);
	});

	it("keeps the override lock when the server has no profile", async () => {
		mocks.profile = null;
		await expect(
			assertResourceLimitsWrite(
				ctx,
				"postgres",
				{ ...current, resourceLimitsOverride: true },
				{ memoryLimit: String(64 * GB) },
			),
		).rejects.toThrow(/set by an administrator/);
	});

	it("releases the override lock when the license lapses", async () => {
		mocks.licensed = false;
		await expect(
			assertResourceLimitsWrite(
				ctx,
				"postgres",
				{ ...current, resourceLimitsOverride: true },
				{ memoryLimit: String(512 * MB) },
			),
		).resolves.toBeUndefined();
	});

	it("lets roles with the override permission write anything", async () => {
		mocks.canOverride = true;
		await expect(
			assertResourceLimitsWrite(ctx, "postgres", current, {
				memoryLimit: String(8 * GB),
			}),
		).resolves.toBeUndefined();
	});
});

describe("assertComposeCommandAllowed", () => {
	const row = {
		command: "compose -p other -f docker-compose.yml up -d",
		serverId: null,
		resourceLimitsOverride: false,
		overrideMemoryLimit: null as string | null,
		overrideCpuLimit: null as string | null,
		environment: { project: { organizationId: "org" } },
	};

	beforeEach(() => {
		mocks.profile = {
			name: "XL",
			limits: { compose: { memoryLimit: String(GB) } },
		};
	});

	it("rejects a custom command under a profile", async () => {
		await expect(assertComposeCommandAllowed(row)).rejects.toThrow(
			/Custom compose commands are not allowed/,
		);
	});

	it("rejects a custom command under an override with a ceiling", async () => {
		await expect(
			assertComposeCommandAllowed({
				...row,
				resourceLimitsOverride: true,
				overrideMemoryLimit: String(2 * GB),
			}),
		).rejects.toThrow(/Custom compose commands are not allowed/);
	});

	it("allows it with an override without ceiling", async () => {
		await expect(
			assertComposeCommandAllowed({ ...row, resourceLimitsOverride: true }),
		).resolves.toBeUndefined();
	});

	it("allows it when the profile sets nothing for compose", async () => {
		mocks.profile = { name: "XL", limits: { compose: { memoryLimit: null } } };
		await expect(assertComposeCommandAllowed(row)).resolves.toBeUndefined();
	});
});

describe("compose containers", () => {
	const caps = { memoryLimit: String(256 * MB), cpuLimit: String(0.5 * CPU) };

	it("limits a container without limits", () => {
		expect(computeContainerUpdate(readContainerLimits({}), caps)).toEqual({
			Memory: 256 * MB,
			MemorySwap: 512 * MB,
			CpuPeriod: 100000,
			CpuQuota: 50000,
		});
	});

	it("caps mem_limit and cpu_quota above the profile", () => {
		const current = readContainerLimits({
			Memory: 8 * GB,
			CpuQuota: 200000,
			CpuPeriod: 100000,
		});
		expect(current.nanoCpus).toBe(2 * CPU);
		expect(computeContainerUpdate(current, caps)).toEqual({
			Memory: 256 * MB,
			MemorySwap: 512 * MB,
			CpuPeriod: 100000,
			CpuQuota: 50000,
		});
	});

	it("keeps NanoCpus for containers that set cpus", () => {
		expect(
			computeContainerUpdate(
				readContainerLimits({ Memory: 128 * MB, NanoCpus: 4 * CPU }),
				caps,
			),
		).toEqual({ NanoCpus: 0.5 * CPU });
	});

	it("leaves compliant containers alone", () => {
		expect(
			computeContainerUpdate(
				readContainerLimits({ Memory: 128 * MB, NanoCpus: 0.25 * CPU }),
				caps,
			),
		).toBeNull();
	});
});

describe("stack services", () => {
	it("caps limits and keeps other resource keys", () => {
		const next = computeSwarmResources(
			{
				Limits: { MemoryBytes: 8 * GB, Pids: 100 },
				Reservations: { GenericResources: ["gpu"] },
			},
			{ memoryLimit: String(GB), cpuReservation: String(0.25 * CPU) },
		);
		expect(next?.Limits).toEqual({
			MemoryBytes: GB,
			NanoCPUs: undefined,
			Pids: 100,
		});
		expect(next?.Reservations?.NanoCPUs).toBe(0.25 * CPU);
		expect(next?.Reservations?.GenericResources).toEqual(["gpu"]);
	});

	it("returns null when nothing changes", () => {
		expect(
			computeSwarmResources(
				{ Limits: { MemoryBytes: GB } },
				{ memoryLimit: String(GB) },
			),
		).toBeNull();
	});
});
