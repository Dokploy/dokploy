import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: vi.fn(async () => ({
		githubId: "gh-1",
		githubUrl: "https://github.com",
		githubAppId: 1,
		githubPrivateKey: "key",
		githubInstallationId: "42",
	})),
}));

vi.mock("@octokit/auth-app", () => ({
	createAppAuth: vi.fn(),
}));

vi.mock("octokit", () => ({
	Octokit: class {
		auth = async () => ({ token: "gh-token" });
	},
}));

const { cloneGithubRepository } = await import(
	"@dokploy/server/utils/providers/github"
);

const tempDirs: string[] = [];

const makeTempDir = (prefix: string) => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
};

const cleanGitEnv = (extra: Record<string, string> = {}) => {
	const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
	delete env.GIT_DIR;
	delete env.GIT_WORK_TREE;
	delete env.GIT_INDEX_FILE;
	delete env.GIT_OBJECT_DIRECTORY;
	delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
	env.GIT_CONFIG_GLOBAL = "/dev/null";
	env.GIT_CONFIG_SYSTEM = "/dev/null";
	return env;
};

const git = (args: string[], env?: NodeJS.ProcessEnv) =>
	execFileSync("git", args, {
		encoding: "utf8",
		env: env ?? cleanGitEnv(),
		stdio: ["ignore", "pipe", "pipe"],
	}).trim();

const createBarePrRepo = (
	rootDir: string,
	objectFormat: "sha1" | "sha256",
	prNumber: string,
	prFileContent: string,
) => {
	const bareDir = join(rootDir, `bare-${objectFormat}`);
	const workDir = join(rootDir, `work-${objectFormat}`);

	git([
		"init",
		"--bare",
		"--initial-branch=main",
		`--object-format=${objectFormat}`,
		bareDir,
	]);
	git(["clone", bareDir, workDir]);

	writeFileSync(join(workDir, "README.md"), "base\n", "utf8");
	git(["-C", workDir, "add", "README.md"]);
	git([
		"-C",
		workDir,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.com",
		"-c",
		"commit.gpgsign=false",
		"commit",
		"-m",
		"base commit",
	]);
	git(["-C", workDir, "push", "origin", "HEAD:refs/heads/main"]);

	writeFileSync(join(workDir, "preview.txt"), prFileContent, "utf8");
	git(["-C", workDir, "add", "preview.txt"]);
	git([
		"-C",
		workDir,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.com",
		"-c",
		"commit.gpgsign=false",
		"commit",
		"-m",
		`pr #${prNumber}`,
	]);
	const prCommitSha = git(["-C", workDir, "rev-parse", "HEAD"]);
	git(["-C", workDir, "push", "origin", `HEAD:refs/pull/${prNumber}/head`]);

	return { bareDir, prCommitSha };
};

const runPreviewClone = (
	command: string,
	bareDir: string,
	cwd?: string,
	extraEnv: Record<string, string> = {},
) =>
	execFileSync("/bin/sh", ["-c", command], {
		cwd,
		encoding: "utf8",
		env: cleanGitEnv({
			GIT_CONFIG_COUNT: "1",
			GIT_CONFIG_KEY_0: `url.${bareDir}.insteadOf`,
			GIT_CONFIG_VALUE_0: "https://github.com/acme/web.git",
			...extraEnv,
		}),
		stdio: ["ignore", "pipe", "pipe"],
	});

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("cloneGithubRepository preview deployments (#6472)", () => {
	it("clones a pull request preview from a SHA-256 GitHub repository", async () => {
		const rootDir = makeTempDir("dokploy-sha256-pr-");
		const { bareDir, prCommitSha } = createBarePrRepo(
			rootDir,
			"sha256",
			"42",
			"hello from sha256 pr\n",
		);
		const outputPath = join(rootDir, "preview-code");

		const command = await cloneGithubRepository({
			appName: "preview-app",
			owner: "acme",
			repository: "web",
			branch: "feature",
			githubId: "gh-1",
			enableSubmodules: false,
			serverId: null,
			outputPathOverride: outputPath,
			pullRequestNumber: "42",
		});

		runPreviewClone(command, bareDir);

		expect(git(["-C", outputPath, "rev-parse", "--show-object-format"])).toBe(
			"sha256",
		);
		expect(git(["-C", outputPath, "rev-parse", "HEAD"])).toBe(prCommitSha);
		expect(prCommitSha).toHaveLength(64);
		expect(readFileSync(join(outputPath, "preview.txt"), "utf8")).toBe(
			"hello from sha256 pr\n",
		);
	});

	it("continues to clone a pull request preview from a SHA-1 GitHub repository", async () => {
		const rootDir = makeTempDir("dokploy-sha1-pr-");
		const { bareDir, prCommitSha } = createBarePrRepo(
			rootDir,
			"sha1",
			"7",
			"hello from sha1 pr\n",
		);
		const outputPath = join(rootDir, "preview-code");

		const command = await cloneGithubRepository({
			appName: "preview-app",
			owner: "acme",
			repository: "web",
			branch: "feature",
			githubId: "gh-1",
			enableSubmodules: false,
			serverId: null,
			outputPathOverride: outputPath,
			pullRequestNumber: "7",
		});

		runPreviewClone(command, bareDir);

		expect(git(["-C", outputPath, "rev-parse", "--show-object-format"])).toBe(
			"sha1",
		);
		expect(git(["-C", outputPath, "rev-parse", "HEAD"])).toBe(prCommitSha);
		expect(prCommitSha).toHaveLength(40);
		expect(readFileSync(join(outputPath, "preview.txt"), "utf8")).toBe(
			"hello from sha1 pr\n",
		);
	});

	it("clones a SHA-1 pull request preview even when GIT_DEFAULT_HASH=sha256 (Git 3.0 default)", async () => {
		const rootDir = makeTempDir("dokploy-sha1-git3-pr-");
		const { bareDir, prCommitSha } = createBarePrRepo(
			rootDir,
			"sha1",
			"8",
			"hello from sha1 under git3 default\n",
		);
		const outputPath = join(rootDir, "preview-code");

		const command = await cloneGithubRepository({
			appName: "preview-app",
			owner: "acme",
			repository: "web",
			branch: "feature",
			githubId: "gh-1",
			enableSubmodules: false,
			serverId: null,
			outputPathOverride: outputPath,
			pullRequestNumber: "8",
		});

		runPreviewClone(command, bareDir, undefined, {
			GIT_DEFAULT_HASH: "sha256",
		});

		expect(git(["-C", outputPath, "rev-parse", "--show-object-format"])).toBe(
			"sha1",
		);
		expect(git(["-C", outputPath, "rev-parse", "HEAD"])).toBe(prCommitSha);
		expect(prCommitSha).toHaveLength(40);
		expect(readFileSync(join(outputPath, "preview.txt"), "utf8")).toBe(
			"hello from sha1 under git3 default\n",
		);
	});

	it("detects SHA-256 even when outputPath is nested inside an outer SHA-1 git repository", async () => {
		const rootDir = makeTempDir("dokploy-sha256-nested-");
		const { bareDir, prCommitSha } = createBarePrRepo(
			rootDir,
			"sha256",
			"19",
			"nested sha256 pr\n",
		);
		const outerSha1Dir = join(rootDir, "outer-sha1");
		git(["init", "--object-format=sha1", outerSha1Dir]);
		const outputPath = join(outerSha1Dir, "nested", "code");

		const command = await cloneGithubRepository({
			appName: "preview-app",
			owner: "acme",
			repository: "web",
			branch: "feature",
			githubId: "gh-1",
			enableSubmodules: false,
			serverId: null,
			outputPathOverride: outputPath,
			pullRequestNumber: "19",
		});

		runPreviewClone(command, bareDir, outerSha1Dir);

		expect(git(["-C", outputPath, "rev-parse", "--show-object-format"])).toBe(
			"sha256",
		);
		expect(git(["-C", outputPath, "rev-parse", "HEAD"])).toBe(prCommitSha);
		expect(readFileSync(join(outputPath, "preview.txt"), "utf8")).toBe(
			"nested sha256 pr\n",
		);
	});

	it("reports a missing PR ref instead of mismatched algorithms on a SHA-256 repository", async () => {
		const rootDir = makeTempDir("dokploy-sha256-missing-ref-");
		const { bareDir } = createBarePrRepo(
			rootDir,
			"sha256",
			"42",
			"existing pr\n",
		);
		const outputPath = join(rootDir, "preview-code");

		const command = await cloneGithubRepository({
			appName: "preview-app",
			owner: "acme",
			repository: "web",
			branch: "feature",
			githubId: "gh-1",
			enableSubmodules: false,
			serverId: null,
			outputPathOverride: outputPath,
			pullRequestNumber: "999",
		});

		let stderr = "";
		try {
			runPreviewClone(command, bareDir);
		} catch (error) {
			stderr = String((error as { stderr?: Buffer | string }).stderr ?? "");
		}

		expect(stderr).toContain("refs/pull/999/head");
		expect(stderr).not.toContain("mismatched algorithms");
		expect(git(["-C", outputPath, "rev-parse", "--show-object-format"])).toBe(
			"sha256",
		);
	});

	it("keeps the token out of the URL and safely quotes pullRequestNumber", async () => {
		const command = await cloneGithubRepository({
			appName: "preview-app",
			owner: "acme",
			repository: "web",
			branch: "feature",
			githubId: "gh-1",
			enableSubmodules: true,
			serverId: null,
			outputPathOverride: "/tmp/dokploy-preview-test/code",
			pullRequestNumber: "42; touch /tmp/pwned",
		});

		expect(command).not.toContain("gh-token@");
		expect(command).not.toContain("extraHeader");
		expect(command).not.toContain("Authorization");
		expect(command).toContain("submodule update --init --recursive --depth 1");
		expect(command).toContain("'refs/pull/42; touch /tmp/pwned/head'");
	});
});
