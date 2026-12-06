import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { db } from "@dokploy/server/db";
import type { Domain } from "@dokploy/server/services/domain";
import type { ApplicationNested } from "@dokploy/server/utils/builders";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	loadOrCreateConfigRemote,
	writeTraefikConfig,
	writeTraefikConfigRemote,
} from "@dokploy/server/utils/traefik/application";
import { removeDomain } from "@dokploy/server/utils/traefik/domain";
import { createForwardAuthMiddleware } from "@dokploy/server/utils/traefik/forward-auth";
import {
	createPathMiddlewares,
	loadRemoteMiddlewares,
} from "@dokploy/server/utils/traefik/middleware";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";

const mocks = vi.hoisted(() => ({
	execAsyncRemote: vi.fn(),
	writeFileRemote: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: mocks.execAsyncRemote,
	writeFileRemote: mocks.writeFileRemote,
}));

describe("traefik config error propagation", () => {
	let cwd: string;
	const sampleConfig = {
		http: {
			routers: {
				"app-router-1": {
					rule: "Host(`app.example.com`)",
					service: "app-service-1",
				},
			},
			services: {},
		},
	};

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dokploy-traefik-err-"));
		vi.spyOn(process, "cwd").mockReturnValue(cwd);
		vi.clearAllMocks();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		fs.rmSync(cwd, { recursive: true, force: true });
	});

	it("propagates remote write failures from writeTraefikConfigRemote", async () => {
		const remoteError = new Error("SSH connection error");
		mocks.writeFileRemote.mockRejectedValue(remoteError);
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);

		await expect(
			writeTraefikConfigRemote(sampleConfig, "my-app", "server-1"),
		).rejects.toThrow("SSH connection error");

		consoleErrorSpy.mockRestore();
	});

	it("propagates local write failures from writeTraefikConfig", () => {
		// `.docker/traefik/dynamic` directory does not exist in tmp cwd, so writeFileSync throws ENOENT.
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);

		expect(() => writeTraefikConfig(sampleConfig, "my-app")).toThrow();

		consoleErrorSpy.mockRestore();
	});

	describe("remote reads", () => {
		let remoteDir: string;
		// Runs the real remote command against a local folder, like the server would.
		const runOnServer = async (_serverId: string, command: string) => ({
			stdout: execSync(
				command.replaceAll("/etc/dokploy/traefik/dynamic", remoteDir),
				{ encoding: "utf8", env: { ...process.env, LANG: "de_DE.UTF-8" } },
			),
			stderr: "",
		});
		const sshDown = new ExecError("SSH connection error: connect ETIMEDOUT", {
			command: "cat",
			serverId: "server-1",
		});

		beforeEach(() => {
			remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), "dokploy-remote-"));
			mocks.execAsyncRemote.mockImplementation(runOnServer);
		});

		afterEach(() => {
			fs.rmSync(remoteDir, { recursive: true, force: true });
		});

		it("returns an empty app config when the file does not exist yet", async () => {
			await expect(
				loadOrCreateConfigRemote("server-1", "missing-app"),
			).resolves.toEqual({ http: { routers: {}, services: {} } });
		});

		it("reads an existing app config", async () => {
			fs.writeFileSync(
				path.join(remoteDir, "my-app.yml"),
				stringify(sampleConfig),
			);
			await expect(
				loadOrCreateConfigRemote("server-1", "my-app"),
			).resolves.toEqual(sampleConfig);
		});

		it("returns empty middlewares when middlewares.yml does not exist", async () => {
			await expect(loadRemoteMiddlewares("server-1")).resolves.toEqual({
				http: { middlewares: {} },
			});
		});

		it("fails instead of returning an empty config when the read fails", async () => {
			mocks.execAsyncRemote.mockRejectedValue(sshDown);
			await expect(
				loadOrCreateConfigRemote("server-1", "my-app"),
			).rejects.toThrow("SSH connection error");
			await expect(loadRemoteMiddlewares("server-1")).rejects.toThrow(
				"SSH connection error",
			);
		});

		it("keeps the app config when a domain is removed during a failed read", async () => {
			mocks.execAsyncRemote.mockRejectedValue(sshDown);
			const app = { appName: "my-app", serverId: "server-1" };

			await expect(
				removeDomain(app as unknown as ApplicationNested, 1),
			).rejects.toThrow("SSH connection error");

			expect(mocks.execAsyncRemote).toHaveBeenCalledTimes(1);
			expect(mocks.writeFileRemote).not.toHaveBeenCalled();
		});

		it("keeps other apps' middlewares when a path middleware is added during a failed read", async () => {
			mocks.execAsyncRemote.mockRejectedValue(sshDown);
			const app = { appName: "my-app", serverId: "server-1" };
			const domain = {
				uniqueConfigKey: 1,
				internalPath: "/api",
				stripPath: false,
				path: "/",
			};

			await expect(
				createPathMiddlewares(
					app as unknown as ApplicationNested,
					domain as unknown as Domain,
				),
			).rejects.toThrow("SSH connection error");

			expect(mocks.writeFileRemote).not.toHaveBeenCalled();
		});

		it("keeps other apps' middlewares when SSO is turned on during a failed read", async () => {
			mocks.execAsyncRemote.mockRejectedValue(sshDown);
			vi.mocked(db.query.forwardAuthSettings.findFirst).mockResolvedValueOnce({
				authDomain: "auth.example.com",
				https: true,
			} as never);
			const app = { appName: "my-app", serverId: "server-1" };
			const domain = { uniqueConfigKey: 1, forwardAuthEnabled: true };

			await expect(
				createForwardAuthMiddleware(
					app as unknown as ApplicationNested,
					domain as unknown as Domain,
				),
			).rejects.toThrow("SSH connection error");

			expect(mocks.writeFileRemote).not.toHaveBeenCalled();
		});
	});
});
