import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const baseDir = fs.mkdtempSync(
	path.join(os.tmpdir(), "dokploy-compose-preview-"),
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
				COMPOSE_PATH: `${BASE_PATH}/compose`,
			};
		},
	};
});

vi.mock("@dokploy/server/db", () => ({
	db: { query: {} },
}));

vi.mock("@dokploy/server/utils/process/execAsync", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/utils/process/execAsync")
	>("@dokploy/server/utils/process/execAsync");
	return {
		...actual,
		execAsyncRemote: vi.fn((_serverId: string, command: string) =>
			actual.execAsync(command),
		),
	};
});

const { cloneGithubRepository } = vi.hoisted(() => ({
	cloneGithubRepository: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/github", () => ({
	cloneGithubRepository,
}));
vi.mock("@dokploy/server/utils/providers/gitlab", () => ({
	cloneGitlabRepository: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/gitea", () => ({
	cloneGiteaRepository: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/bitbucket", () => ({
	cloneBitbucketRepository: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/git", () => ({
	cloneGitRepository: vi.fn(),
}));

import type { Compose } from "@dokploy/server/services/compose";
import {
	cloneCompose,
	getComposePreviewPath,
	withComposePreview,
} from "@dokploy/server/utils/docker/domain";
import { execAsync } from "@dokploy/server/utils/process/execAsync";

const codeDir = path.join(baseDir, "local", "compose", "my-app", "code");
const previewDir = path.join(baseDir, "local", "compose", "my-app", "preview");

const compose = {
	composeId: "compose-1",
	appName: "my-app",
	sourceType: "github",
	composePath: "docker-compose.yml",
	serverId: null,
} as unknown as Compose;

beforeEach(() => {
	fs.rmSync(codeDir, { recursive: true, force: true });
	fs.rmSync(previewDir, { recursive: true, force: true });
	fs.mkdirSync(codeDir, { recursive: true });
	fs.writeFileSync(
		path.join(codeDir, ".env"),
		"WEB_ORIGIN=https://example.com\n",
	);
	fs.writeFileSync(
		path.join(codeDir, "docker-compose.yml"),
		"services:\n  deployed:\n    image: nginx\n",
	);
	cloneGithubRepository.mockReset();
	cloneGithubRepository.mockImplementation(
		async ({ outputPathOverride }: { outputPathOverride?: string }) => {
			const target = outputPathOverride as string;
			fs.mkdirSync(target, { recursive: true });
			fs.writeFileSync(
				path.join(target, "docker-compose.yml"),
				"services:\n  fromRepository:\n    image: nginx\n",
			);
			return "true";
		},
	);
});

afterAll(() => {
	fs.rmSync(baseDir, { recursive: true, force: true });
});

describe("withComposePreview", () => {
	it("clones outside code/ and leaves the deployed files alone", async () => {
		const seen = await withComposePreview(compose, async (codePath) => {
			expect(path.dirname(codePath)).toBe(previewDir);
			return fs.readFileSync(path.join(codePath, "docker-compose.yml"), "utf8");
		});

		expect(seen).toContain("fromRepository");
		expect(cloneGithubRepository).toHaveBeenCalledTimes(1);
		expect(
			path.dirname(
				cloneGithubRepository.mock.calls[0]?.[0].outputPathOverride as string,
			),
		).toBe(previewDir);
		expect(fs.readFileSync(path.join(codeDir, ".env"), "utf8")).toBe(
			"WEB_ORIGIN=https://example.com\n",
		);
		expect(
			fs.readFileSync(path.join(codeDir, "docker-compose.yml"), "utf8"),
		).toBe("services:\n  deployed:\n    image: nginx\n");
	});

	it("removes the clone after reading", async () => {
		await withComposePreview(compose, async () => null);

		expect(fs.existsSync(previewDir)).toBe(false);
	});

	it("removes the clone when the read fails", async () => {
		await expect(
			withComposePreview(compose, async () => {
				throw new Error("invalid compose");
			}),
		).rejects.toThrow("invalid compose");

		expect(fs.existsSync(previewDir)).toBe(false);
	});

	it("gives each call its own directory", async () => {
		const first = await withComposePreview(
			compose,
			async (codePath) => codePath,
		);
		const second = await withComposePreview(
			compose,
			async (codePath) => codePath,
		);

		expect(first).not.toBe(second);
	});

	it("writes raw sources to the preview directory", async () => {
		const rawCompose = {
			...compose,
			sourceType: "raw",
			composeFile: "services:\n  fromRaw:\n    image: nginx\n",
		} as unknown as Compose;
		const target = path.join(previewDir, "raw");
		const command = await cloneCompose(rawCompose, target);

		expect(command).toContain(target);
		expect(command).not.toContain(codeDir);
		fs.mkdirSync(target, { recursive: true });
		await execAsync(command);
		expect(
			fs.readFileSync(path.join(target, "docker-compose.yml"), "utf8"),
		).toContain("fromRaw");
		expect(
			fs.readFileSync(path.join(codeDir, "docker-compose.yml"), "utf8"),
		).toBe("services:\n  deployed:\n    image: nginx\n");
	});

	it("keeps the clone next to code/ on the remote server", () => {
		expect(
			getComposePreviewPath({
				...compose,
				serverId: "server-1",
			} as unknown as Compose),
		).toBe(path.join(baseDir, "remote", "compose", "my-app", "preview"));
	});
});
