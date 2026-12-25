import { db } from "@dokploy/server/db";
import { loginOrganizationRegistries } from "@dokploy/server/services/registry";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	execAsync,
	execAsyncRemote,
	execFileAsync,
} from "@dokploy/server/utils/process/execAsync";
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
	createdAt,
});

const gitlab = registry("GitLab", "registry.gitlab.com", "glpat-secret");
const ghcr = registry("GHCR", "ghcr.io", "ghp-secret");
const logPath = "/etc/dokploy/logs/app/deploy.log";

const findMany = vi.mocked(db.query.registry.findMany);
const localExec = vi.mocked(execAsync);
const localExecFile = vi.mocked(execFileAsync);
const remoteExec = vi.mocked(execAsyncRemote);

describe("loginOrganizationRegistries (#5565)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		localExecFile.mockResolvedValue({ stdout: "", stderr: "" });
		remoteExec.mockResolvedValue({ stdout: "", stderr: "" });
		localExec.mockResolvedValue({ stdout: "", stderr: "" });
	});

	it("logs in on the Dokploy host with the password on stdin", async () => {
		findMany.mockResolvedValue([gitlab] as never);

		await loginOrganizationRegistries(
			"org-1",
			null,
			logPath,
			"docker compose config --images",
		);

		expect(localExec).not.toHaveBeenCalled();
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
		findMany.mockResolvedValue([gitlab] as never);

		await loginOrganizationRegistries("org-1", "server-1", logPath);

		expect(remoteExec).toHaveBeenCalledWith(
			"server-1",
			"docker login 'registry.gitlab.com' --username 'GitLab-user' --password-stdin",
			undefined,
			"glpat-secret",
		);
	});

	const older = {
		...registry("Old", "ghcr.io", "old"),
		imagePrefix: "ghcr.io/user-a",
	};
	const newer = {
		...registry("New", "ghcr.io", "new", "2026-02-01T00:00:00.000Z"),
		imagePrefix: "user-b",
	};
	const imagesCommand = "docker compose config --images";

	it("uses the matching prefix instead of the newest login on a shared host (#6223)", async () => {
		findMany.mockResolvedValue([newer, older] as never);
		localExec.mockResolvedValueOnce({
			stdout: "ghcr.io/user-a/private-image:latest\n",
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "old" },
		]);
	});

	it("uses an existing registry on the target server without re-saving it (#6227)", async () => {
		findMany.mockResolvedValue([older, newer] as never);
		remoteExec.mockResolvedValueOnce({
			stdout: "ghcr.io/user-b/app@sha256:abc\r\n",
			stderr: "",
		});

		await loginOrganizationRegistries(
			"org-1",
			"server-1",
			logPath,
			imagesCommand,
		);

		expect(remoteExec.mock.calls).toEqual([
			["server-1", imagesCommand],
			[
				"server-1",
				"docker login 'ghcr.io' --username 'New-user' --password-stdin",
				undefined,
				"new",
			],
		]);
		expect(localExecFile).not.toHaveBeenCalled();
	});

	it("leaves a server's saved login alone when accounts have no matching prefix (#6227)", async () => {
		findMany.mockResolvedValue([
			registry("First", "registry.example.com", "first"),
			registry("Second", "registry.example.com", "second"),
		] as never);
		remoteExec.mockResolvedValueOnce({
			stdout: "registry.example.com/project/api:latest",
			stderr: "",
		});

		await loginOrganizationRegistries(
			"org-1",
			"server-1",
			logPath,
			imagesCommand,
		);

		expect(remoteExec.mock.calls).toEqual([
			["server-1", imagesCommand],
			["server-1", expect.stringContaining("Keeping the existing login")],
		]);
		expect(localExecFile).not.toHaveBeenCalled();
	});

	it("ignores images no account matches, like a public one on the same host", async () => {
		findMany.mockResolvedValue([older, newer] as never);
		localExec.mockResolvedValueOnce({
			stdout: "ghcr.io/user-b/app\nghcr.io/public/tool\npostgres:16",
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "new" },
		]);
	});

	it("keeps the existing login when one of the images is ambiguous", async () => {
		findMany.mockResolvedValue([
			{ ...older, imagePrefix: "team" },
			{ ...newer, imagePrefix: "team" },
			{ ...newer, username: "other", imagePrefix: "other" },
		] as never);
		localExec.mockResolvedValueOnce({
			stdout: "ghcr.io/team/app\nghcr.io/other/app",
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile).not.toHaveBeenCalled();
	});

	it("uses the newest entry when the same account is saved twice", async () => {
		findMany.mockResolvedValue([
			{ ...newer, username: "user-b", password: "rotated" },
			{ ...older, username: "user-b", imagePrefix: "ghcr.io/user-b" },
		] as never);
		localExec.mockResolvedValueOnce({
			stdout: "ghcr.io/user-b/app",
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "rotated" },
		]);
	});

	it("skips shared hosts that are absent from the Compose project", async () => {
		findMany.mockResolvedValue([older, newer] as never);
		localExec.mockResolvedValueOnce({ stdout: "alpine:latest", stderr: "" });
		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);
		expect(localExecFile).not.toHaveBeenCalled();
		expect(localExec.mock.calls).toEqual([[imagesCommand]]);
	});

	it("preserves shared logins when a custom command has no image list", async () => {
		findMany.mockResolvedValue([older, newer] as never);
		await loginOrganizationRegistries("org-1", null, logPath);
		expect(localExecFile).not.toHaveBeenCalled();
		expect(localExec).toHaveBeenCalledWith(
			expect.stringContaining("Keeping the existing login"),
		);
	});

	it.each([
		"ghcr.io/user-a-team/app",
		"ghcr.io/user-a/app\nghcr.io/user-b/app",
	])(
		"preserves the current login when no one account matches %s",
		async (images) => {
			findMany.mockResolvedValue([older, newer] as never);
			localExec.mockResolvedValueOnce({ stdout: images, stderr: "" });

			await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

			expect(localExecFile).not.toHaveBeenCalled();
			expect(localExec).toHaveBeenLastCalledWith(
				expect.stringContaining("ghcr.io"),
			);
		},
	);

	it("matches the longest complete namespace and keeps ports distinct", async () => {
		const host = "registry.example.com:5000";
		findMany.mockResolvedValue([
			{ ...older, registryUrl: host, imagePrefix: "team/" },
			{ ...newer, registryUrl: host, imagePrefix: "team/api" },
		] as never);
		localExec.mockResolvedValueOnce({
			stdout: `${host}/team/api/image:dev\nregistry.example.com:6000/team/web`,
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "new" },
		]);
	});

	it("groups Docker Hub aliases and falls back to the username for a missing prefix", async () => {
		findMany.mockResolvedValue([
			registry("One", "", "first"),
			registry("Two", "docker.io", "second"),
		] as never);
		localExec.mockResolvedValueOnce({
			stdout: "one-user/app:latest",
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "first" },
		]);
	});

	it.each(["index.docker.io", "registry-1.docker.io"])(
		"matches a full %s prefix across Docker Hub image names",
		async (alias) => {
			findMany.mockResolvedValue([
				{ ...older, registryUrl: "docker.io", imagePrefix: `${alias}/user-a` },
				{ ...newer, registryUrl: "" },
			] as never);
			localExec.mockResolvedValueOnce({
				stdout: `${alias}/user-a/app:latest\ndocker.io/user-a/api\nuser-a/web`,
				stderr: "",
			});

			await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

			expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
				{ input: "old" },
			]);
		},
	);

	it("keeps the existing login when Docker Hub aliases give two accounts the same prefix", async () => {
		findMany.mockResolvedValue([
			{
				...older,
				registryUrl: "docker.io",
				imagePrefix: "index.docker.io/user-a",
			},
			{ ...newer, registryUrl: "", imagePrefix: "user-a" },
		] as never);
		localExec.mockResolvedValueOnce({ stdout: "user-a/app", stderr: "" });

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile).not.toHaveBeenCalled();
		expect(localExec).toHaveBeenLastCalledWith(
			expect.stringContaining("Keeping the existing login"),
		);
	});

	it("keeps the server login for identical prefixes", async () => {
		findMany.mockResolvedValue([
			older,
			{ ...newer, imagePrefix: "user-a" },
		] as never);
		localExec.mockResolvedValueOnce({
			stdout: "ghcr.io/user-a/app",
			stderr: "",
		});

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile).not.toHaveBeenCalled();
		expect(localExec).toHaveBeenLastCalledWith(
			expect.stringContaining("Keeping the existing login"),
		);
	});

	it("does not overwrite shared credentials or log config errors if image discovery fails", async () => {
		findMany.mockResolvedValue([older, newer, gitlab] as never);
		localExec.mockRejectedValueOnce(new Error("private env value"));

		await loginOrganizationRegistries("org-1", null, logPath, imagesCommand);

		expect(localExecFile.mock.calls.map((call) => call[2])).toEqual([
			{ input: "glpat-secret" },
		]);
		expect(localExec).toHaveBeenLastCalledWith(
			expect.stringContaining("ghcr.io"),
		);
		expect(localExec.mock.calls[1]?.[0]).not.toContain("private env value");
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
