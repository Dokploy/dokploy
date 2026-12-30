import { VALID_BRANCH_REGEX } from "@dokploy/server";
import { describe, expect, it } from "vitest";

describe("VALID_BRANCH_REGEX", () => {
	it.each([
		"main",
		"feature/login-page",
		"release/v1.2.3",
		"fix_issue#123",
		"feature/中文分支",
		"release/测试-1.0",
		"機能/ログイン",
		"기능/테스트",
		"feat/über-fix",
		"feat/cafe\u0301",
		"feature/हिन्दी",
		"ветка/тест",
	])("accepts valid branch %s", (branch) => {
		expect(VALID_BRANCH_REGEX.test(branch)).toBe(true);
	});

	it.each([
		"",
		"main branch",
		"main;rm -rf /",
		"feat/$(whoami)",
		"feat/`id`",
		"main|cat",
		"main&echo",
		"main\necho",
		"feat/'quote'",
		'feat/"quote"',
		"feat\\slash",
		"feat:colon",
		"feat~1",
		"feat^2",
		"feat*glob",
		"feat?mark",
		"feat[0]",
	])("rejects invalid branch %s", (branch) => {
		expect(VALID_BRANCH_REGEX.test(branch)).toBe(false);
	});
});
