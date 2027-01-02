import { DATABASE_PASSWORD_REGEX } from "@dokploy/server/db/schema/utils";
import { parse } from "dotenv";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "@/server/api/root";
import { isAllowedForOAuthClient } from "@/server/api/utils/oauth-access";
import { mergeEnv, redactSecrets } from "@/server/mcp/redact";
import { callTool, toolDefinitions } from "@/server/mcp/tools";

const ctx = { session: null, user: null } as never;

describe("tool list", () => {
	it("has valid, unique names", () => {
		const names = toolDefinitions.map(({ name }) => name);
		expect(new Set(names).size).toBe(names.length);
		for (const name of names) expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
	});

	it("only offers what a connected app may call", () => {
		for (const { name } of toolDefinitions) {
			expect(isAllowedForOAuthClient(name.replace("-", "."))).toBe(true);
		}
	});

	it("never asks for whole environments", () => {
		for (const { inputSchema } of toolDefinitions) {
			const fields = Object.keys(inputSchema.properties ?? {});
			expect(fields).not.toContain("env");
			for (const field of inputSchema.required ?? []) {
				expect(fields).toContain(field);
			}
		}
	});

	it("escapes [ inside character classes", () => {
		const patterns: string[] = [];
		JSON.stringify(toolDefinitions, (key, value) => {
			if (key === "pattern") patterns.push(value);
			return value;
		});
		expect(patterns).toContain(DATABASE_PASSWORD_REGEX.source);
		for (const pattern of patterns) {
			const unescaped = pattern.replace(/\\./g, "");
			expect(unescaped, pattern).not.toMatch(/\[[^\]]*\[/);
		}
	});
});

describe("calling a tool", () => {
	it.each([
		["an unknown tool", "user-createApiKey", {}, "Unknown tool"],
		[
			"a field that is not offered",
			"application-update",
			{ applicationId: "a", env: "A=1" },
			"Unknown argument: env",
		],
		[
			"a hidden value sent back",
			"compose-update",
			{ composeId: "c", composeFile: "x: [REDACTED]" },
			"can't be saved",
		],
		["a request without a user", "project-all", {}, "UNAUTHORIZED"],
	])("rejects %s", async (_case, name, args, message) => {
		const result = await callTool(ctx, name, args);
		expect(result).toMatchObject({ isError: true });
		expect(result.content[0]?.text).toContain(message);
	});
});

describe("tool results", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	const mockCaller = (caller: unknown) =>
		vi.spyOn(appRouter, "createCaller").mockReturnValue(caller as never);

	it("hides credentials in logs and errors", async () => {
		const line = "connecting to postgres://user:hunter2@db/app";
		const readLogs = vi
			.fn()
			.mockResolvedValueOnce(line)
			.mockRejectedValueOnce(new Error(line));
		mockCaller({ application: { readLogs } });
		for (const isError of [undefined, true]) {
			const result = await callTool(ctx, "application-readLogs", {
				applicationId: "a",
			});
			expect(result).toMatchObject(isError ? { isError } : {});
			expect(result.content[0]?.text).toBe(
				"connecting to postgres://[REDACTED]@db/app",
			);
		}
	});

	it.each([
		["application", "applicationId"],
		["compose", "composeId"],
	])("keeps every parallel %s environment edit", async (type, idField) => {
		let env = "KEEP=1";
		const pause = () => new Promise((resolve) => setTimeout(resolve, 1));
		mockCaller({
			[type]: {
				one: async () => {
					const current = { env };
					await pause();
					return current;
				},
				saveEnvironment: async (input: { env: string }) => {
					await pause();
					if (input.env.includes("FAIL")) throw new Error("failed");
					env = input.env;
					return true;
				},
			},
		});
		const results = await Promise.all(
			["A", "FAIL", "B", "C"].map((name) =>
				callTool(ctx, `${type}-setEnvironment`, {
					[idField]: "s",
					set: { [name]: "1" },
				}),
			),
		);
		expect(results.filter((result) => "isError" in result)).toHaveLength(1);
		expect(env).toBe("KEEP=1\nA=1\nB=1\nC=1");
	});
});

describe("redactSecrets", () => {
	it("hides secrets at any depth and keeps variable names", () => {
		const text = JSON.stringify(
			redactSecrets({
				name: "api",
				env: "# note\nDB_URL=postgres://u:hunter2@db\nKEY='multi\nhunter2'",
				databasePassword: "hunter2",
				customGitUrl: "https://me:hunter2@git.example.com/a.git",
				customGitSSHKeyId: "key-1",
				github: [
					{ githubPrivateKey: "hunter2", githubClientSecret: "hunter2" },
				],
				mounts: [{ content: "hunter2", mountPath: "/a" }],
			}),
		);
		expect(text).not.toContain("hunter2");
		expect(text).toContain("DB_URL=[REDACTED]\\nKEY=[REDACTED]");
		expect(text).toContain("key-1");
		expect(text).toContain("/a");
	});
});

describe("mergeEnv", () => {
	const env = "# keep me\nA=1\nB='two\nlines'\n\nC=3 # note\nD=4";

	it("changes only what was asked", () => {
		const merged = mergeEnv(env, { A: "9", NEW: "x=y" }, ["C"]);
		expect(merged).toContain("# keep me");
		expect(parse(merged)).toEqual({
			A: "9",
			B: "two\nlines",
			D: "4",
			NEW: "x=y",
		});
	});

	it.each([
		"a b",
		"p#ss",
		" edge ",
		"it's",
		'say "hi"',
		"$1$&",
		"l1\nl2",
		"",
		"'q'",
	])("round-trips %j", (value) => {
		expect(parse(mergeEnv(env, { A: value }, [])).A).toBe(value);
	});

	it("works from an empty environment", () => {
		expect(mergeEnv(null, { A: "1" }, [])).toBe("A=1");
	});
});
