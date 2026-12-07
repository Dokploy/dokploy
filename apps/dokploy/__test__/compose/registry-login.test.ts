import { db } from "@dokploy/server/db";
import { registry as registryTable } from "@dokploy/server/db/schema";
import { loginOrganizationRegistries } from "@dokploy/server/services/registry";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	execAsync,
	execAsyncRemote,
	execFileAsync,
} from "@dokploy/server/utils/process/execAsync";
import { and, asc, eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	execFileAsync: vi.fn(),
}));

const registry = (
	name: string,
	url: string,
	password: string,
	createdAt = "2026-01-01T00:00:00.000Z",
) => ({
	registryId: name,
	registryName: name,
	registryUrl: url,
	username: `${name}-user`,
	password,
	imagePrefix: null,
	registryType: "cloud" as const,
	organizationId: "org-1",
	serverId: null,
	createdAt,
});

const gitlab = registry("GitLab", "registry.gitlab.com", "glpat-secret");
const ghcr = registry("GHCR", "ghcr.io", "ghp-secret");
const logPath = "/etc/dokploy/logs/app/deploy.log";

const findMany = vi.mocked(db.query.registry.findMany);
const localExec = vi.mocked(execAsync);
const localExecFile = vi.mocked(execFileAsync);
const remoteExec = vi.mocked(execAsyncRemote);

describe("loginOrganizationRegistries", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		localExecFile.mockResolvedValue({ stdout: "", stderr: "" });
		remoteExec.mockResolvedValue({ stdout: "", stderr: "" });
		localExec.mockResolvedValue({ stdout: "", stderr: "" });
	});

	it("logs in on the Dokploy host with the password on stdin", async () => {
		findMany.mockResolvedValue([gitlab] as never);

		await loginOrganizationRegistries("org-1", null, logPath);

		expect(findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: and(
					eq(registryTable.organizationId, "org-1"),
					isNull(registryTable.serverId),
				),
			}),
		);
		expect(localExecFile).toHaveBeenCalledWith(
			"docker",
			[
				"login",
				"registry.gitlab.com",
				"--username",
				"GitLab-user",
				"--password-stdin",
			],
			{ input: "glpat-secret" },
		);
	});

	it("logs in on a remote server without putting the password in the command", async () => {
		findMany.mockResolvedValue([{ ...gitlab, serverId: "server-1" }]);

		await loginOrganizationRegistries("org-1", "server-1", logPath);

		expect(findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: and(
					eq(registryTable.organizationId, "org-1"),
					eq(registryTable.serverId, "server-1"),
				),
			}),
		);
		expect(remoteExec).toHaveBeenCalledWith(
			"server-1",
			"docker login 'registry.gitlab.com' --username 'GitLab-user' --password-stdin",
			undefined,
			"glpat-secret",
		);
	});

	it("logs in to the newest registry last so it wins for a shared host", async () => {
		const older = registry("Old", "ghcr.io", "old", "2026-01-01T00:00:00.000Z");
		const newer = registry("New", "ghcr.io", "new", "2026-02-01T00:00:00.000Z");
		findMany.mockResolvedValue([older, newer] as never);

		await loginOrganizationRegistries("org-1", null, logPath);

		expect(findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				orderBy: [asc(registryTable.createdAt), asc(registryTable.registryId)],
			}),
		);
		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "old" },
			{ input: "new" },
		]);
	});

	it("logs in to a Docker Hub registry saved with a blank URL as-is", async () => {
		findMany.mockResolvedValue([registry("Docker Hub", "", "hub")] as never);

		await loginOrganizationRegistries("org-1", null, logPath);

		expect(localExecFile).toHaveBeenCalledWith(
			"docker",
			["login", "", "--username", "Docker Hub-user", "--password-stdin"],
			{ input: "hub" },
		);
	});

	it("logs the failure without the password and continues", async () => {
		findMany.mockResolvedValue([gitlab, ghcr] as never);
		localExecFile.mockRejectedValueOnce(
			new Error("unauthorized: bad token glpat-secret"),
		);

		await loginOrganizationRegistries("org-1", null, logPath);

		expect(localExec).toHaveBeenCalledWith(
			`echo '⚠️ Could not log in to registry GitLab: unauthorized: bad token ***' >> '${logPath}'`,
		);
		expect(localExecFile).toHaveBeenCalledTimes(2);
	});

	it("keeps Docker's reason from a remote failure without the password", async () => {
		findMany.mockResolvedValue([gitlab] as never);
		remoteExec.mockRejectedValueOnce(
			new ExecError("Remote command failed with exit code 1", {
				command: "docker login",
				stderr: "unauthorized: Access denied for glpat-secret\n",
				exitCode: 1,
				serverId: "server-1",
			}),
		);

		await loginOrganizationRegistries("org-1", "server-1", logPath);

		expect(remoteExec).toHaveBeenLastCalledWith(
			"server-1",
			`echo '⚠️ Could not log in to registry GitLab: Remote command failed with exit code 1. Stderr: unauthorized: Access denied for ***' >> '${logPath}'`,
		);
	});

	it("does not fail the deploy when the warning cannot be written", async () => {
		findMany.mockResolvedValue([gitlab] as never);
		remoteExec
			.mockRejectedValueOnce(new Error("login failed"))
			.mockRejectedValueOnce(new Error("ssh down"));

		await expect(
			loginOrganizationRegistries("org-1", "server-1", logPath),
		).resolves.toBeUndefined();
	});
});
