import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const baseDir = fs.mkdtempSync(
	path.join(os.tmpdir(), "dokploy-mount-basepath-"),
);

vi.mock("@dokploy/server/constants", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/constants")
	>("@dokploy/server/constants");
	return {
		...actual,
		paths: (isServer = false) => {
			const BASE_PATH = path.join(baseDir, isServer ? "remote" : "local");
			return {
				...actual.paths(isServer),
				BASE_PATH,
				APPLICATIONS_PATH: `${BASE_PATH}/applications`,
				COMPOSE_PATH: `${BASE_PATH}/compose`,
			};
		},
	};
});

vi.mock("@dokploy/server/db", () => ({
	db: { query: { mounts: { findFirst: vi.fn() } } },
}));

import { db } from "@dokploy/server/db";
import { getBaseFilesPath, getServerId } from "@dokploy/server/services/mount";

const mockMount = (overrides: Record<string, unknown> = {}) => {
	vi.mocked(db.query.mounts.findFirst).mockResolvedValue({
		mountId: "mount-1",
		type: "file",
		filePath: "/templates/headscale.yaml",
		serviceType: "compose",
		applicationId: null,
		composeId: "compose-1",
		compose: { serverId: null, appName: "my-app" },
		...overrides,
	} as never);
};

beforeEach(() => {
	vi.clearAllMocks();
});

afterAll(() => {
	fs.rmSync(baseDir, { recursive: true, force: true });
});

// Regression test for #5823: a mount row whose serviceType no longer matches
// the foreign key it belongs to used to fall through every branch and return
// the relative "files" path, so the file was written into the Dokploy
// container's cwd instead of the service directory on the host.
describe("getBaseFilesPath", () => {
	it("resolves the compose directory when serviceType says application", async () => {
		mockMount({ serviceType: "application", application: null });

		expect(await getBaseFilesPath("mount-1")).toBe(
			path.join(baseDir, "local", "compose", "my-app", "files"),
		);
	});

	it("resolves the application directory when serviceType says compose", async () => {
		mockMount({
			serviceType: "compose",
			compose: null,
			composeId: null,
			applicationId: "app-1",
			application: { serverId: null, appName: "web" },
		});

		expect(await getBaseFilesPath("mount-1")).toBe(
			path.join(baseDir, "local", "applications", "web", "files"),
		);
	});

	it("uses the remote base path for services on another server", async () => {
		mockMount({
			serviceType: "application",
			application: null,
			compose: { serverId: "server-1", appName: "my-app" },
		});

		expect(await getBaseFilesPath("mount-1")).toBe(
			path.join(baseDir, "remote", "compose", "my-app", "files"),
		);
	});

	it("never returns a relative path when no service is attached", async () => {
		mockMount({
			serviceType: "application",
			application: null,
			compose: null,
			composeId: null,
			applicationId: null,
		});

		await expect(getBaseFilesPath("mount-1")).rejects.toThrow(/mount-1/);
	});
});

describe("getServerId", () => {
	it("follows the attached service instead of serviceType", async () => {
		mockMount({
			serviceType: "application",
			application: null,
			compose: { serverId: "server-1", appName: "my-app" },
		});

		expect(
			await getServerId((await db.query.mounts.findFirst()) as never),
		).toBe("server-1");
	});
});
