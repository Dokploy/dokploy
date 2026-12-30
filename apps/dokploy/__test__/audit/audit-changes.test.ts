import { diffAuditRows } from "@dokploy/server/services/proprietary/audit-changes";
import { describe, expect, it } from "vitest";

describe("diffAuditRows", () => {
	it("reports only the fields that changed", () => {
		expect(
			diffAuditRows(
				{ name: "a", buildArgs: null, replicas: 1, applicationStatus: "idle" },
				{ name: "a", buildArgs: "", replicas: 3, applicationStatus: "done" },
			),
		).toEqual([{ field: "replicas", before: 1, after: 3 }]);
	});

	it("reports env variables by name and never by value", () => {
		const changes = diffAuditRows(
			{ env: "KEEP=1\nOLD=secret-old\nROTATED=secret-a" },
			{ env: "KEEP=1\nNEW=secret-new\nROTATED=secret-b" },
		);
		expect(changes).toEqual([
			{ field: "env", added: ["NEW"], removed: ["OLD"], changed: ["ROTATED"] },
		]);
		expect(JSON.stringify(changes)).not.toContain("secret");
	});

	it("hides secrets, scripts and values that only differ in a redacted part", () => {
		expect(
			diffAuditRows(
				{
					databasePassword: "old",
					script: "echo a",
					customGitUrl: "https://user:a@git.test/r",
				},
				{
					databasePassword: "new",
					script: "echo b",
					customGitUrl: "https://user:b@git.test/r",
				},
			),
		).toEqual([
			{ field: "databasePassword", redacted: true },
			{ field: "script", redacted: true },
			{ field: "customGitUrl", redacted: true },
		]);
	});
});

describe("diffAuditRows with nested config", () => {
	it("opens serialized SSO config without leaking the client secret", () => {
		const changes = diffAuditRows(
			{
				oidcConfig: JSON.stringify({ clientId: "a", clientSecret: "s3cr3t-1" }),
			},
			{
				oidcConfig: JSON.stringify({ clientId: "b", clientSecret: "s3cr3t-2" }),
			},
		);
		expect(changes).toEqual([
			{ field: "oidcConfig.clientId", before: "a", after: "b" },
			{ field: "oidcConfig.clientSecret", redacted: true },
		]);
		expect(JSON.stringify(changes)).not.toContain("s3cr3t");
	});

	it("never stores health check commands", () => {
		const check = (token: string) => ({
			healthCheckSwarm: {
				Test: [
					"CMD-SHELL",
					`curl -H "Authorization: Bearer ${token}" localhost`,
				],
				Retries: 3,
			},
		});
		expect(diffAuditRows(check("tok-1"), check("tok-2"))).toEqual([
			{ field: "healthCheckSwarm.Test", redacted: true },
		]);
		const added = diffAuditRows({ healthCheckSwarm: null }, check("tok-1"));
		expect(JSON.stringify(added)).not.toContain("tok-1");
	});

	it("reports lists by what was added and removed", () => {
		expect(
			diffAuditRows(
				{ accessedProjects: ["p1", "p2"] },
				{ accessedProjects: ["p2", "p3"] },
			),
		).toEqual([
			{
				field: "accessedProjects",
				added: ["p3"],
				removed: ["p1"],
				changed: [],
			},
		]);
	});

	it("does not leak a secret when a whole config is added", () => {
		const changes = diffAuditRows(
			{ oidcConfig: null },
			{ oidcConfig: JSON.stringify({ clientId: "a", clientSecret: "s3cr3t" }) },
		);
		expect(JSON.stringify(changes)).not.toContain("s3cr3t");
	});
});
