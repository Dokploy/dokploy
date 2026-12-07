import { registry } from "@dokploy/server/db/schema";
import {
	assertNoAssignedRegistries,
	removeRegistry,
} from "@dokploy/server/services/registry";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findFirst: vi.fn(),
	returning: vi.fn(),
	localLogout: vi.fn(),
	remoteLogout: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: { registry: { findFirst: mocks.findFirst } },
		delete: () => ({ where: () => ({ returning: mocks.returning }) }),
	},
}));
vi.mock("@dokploy/server/constants", () => ({ IS_CLOUD: false }));
vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: mocks.localLogout,
	execAsyncRemote: mocks.remoteLogout,
}));

beforeEach(() => vi.resetAllMocks());

describe("server removal", () => {
	it("keeps the registry foreign key from cascading a server deletion", () => {
		const foreignKey = getTableConfig(registry).foreignKeys.find((fk) =>
			fk.reference().columns.includes(registry.serverId),
		);
		expect(foreignKey?.onDelete).toBe("no action");
	});

	it("requires assigned registries to be moved or removed first", async () => {
		mocks.findFirst
			.mockResolvedValueOnce({ registryId: "reg" })
			.mockResolvedValueOnce(undefined);
		await expect(assertNoAssignedRegistries("server-1")).rejects.toThrow(
			"Reassign or remove",
		);
		expect(mocks.findFirst).toHaveBeenCalledWith({
			where: eq(registry.serverId, "server-1"),
			columns: { registryId: true },
		});
		await expect(
			assertNoAssignedRegistries("server-1"),
		).resolves.toBeUndefined();
	});
});

describe("registry removal", () => {
	const removed = {
		registryId: "reg",
		serverId: "server-1",
		registryUrl: "ghcr.io",
	};

	it("returns the deleted registry with a warning when its server is offline", async () => {
		mocks.returning.mockResolvedValue([removed]);
		mocks.remoteLogout.mockRejectedValue(new Error("SSH unavailable"));
		await expect(removeRegistry("reg")).resolves.toEqual({
			...removed,
			logoutWarning: expect.stringContaining("Docker logout failed"),
		});
		expect(mocks.remoteLogout).toHaveBeenCalledWith(
			"server-1",
			"docker logout 'ghcr.io'",
		);
		expect(mocks.localLogout).not.toHaveBeenCalled();
	});

	it("logs out on the Dokploy host for a local registry", async () => {
		mocks.returning.mockResolvedValue([{ ...removed, serverId: null }]);
		await expect(removeRegistry("reg")).resolves.toHaveProperty(
			"logoutWarning",
			null,
		);
		expect(mocks.localLogout).toHaveBeenCalledWith("docker logout 'ghcr.io'");
		expect(mocks.remoteLogout).not.toHaveBeenCalled();
	});

	it("skips logout if the registry could not be deleted", async () => {
		mocks.returning.mockRejectedValue(new Error("database unavailable"));
		await expect(removeRegistry("reg")).rejects.toThrow(
			"Error removing this registry",
		);
		expect(mocks.localLogout).not.toHaveBeenCalled();
		expect(mocks.remoteLogout).not.toHaveBeenCalled();
	});
});
