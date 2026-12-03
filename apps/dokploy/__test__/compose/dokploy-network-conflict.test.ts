import { execFileSync } from "node:child_process";
import { getDokployNetworkConflictCommand } from "@dokploy/server/utils/docker/domain";
import { describe, expect, it } from "vitest";

// Rows as `docker ps --format` prints them: project/namespace, service, networks
const row = (...fields: string[]) => fields.join("\t");

const run = (command: string, rows: string[], dockerExit = 0) =>
	execFileSync(
		"bash",
		[
			"-c",
			`set -e; docker() { printf '%s\\n' "$ROWS"; return ${dockerExit}; }; ${command}`,
		],
		{ env: { ...process.env, ROWS: rows.join("\n") }, encoding: "utf8" },
	);

const spec = (services: Record<string, string[]>) => ({
	services: Object.fromEntries(
		Object.entries(services).map(([name, networks]) => [
			name,
			{ image: "alpine", networks },
		]),
	),
});

const web = ["dokploy-network", "default"];

describe("getDokployNetworkConflictCommand", () => {
	it("emits nothing when no service is on dokploy-network", () => {
		expect(
			getDokployNetworkConflictCommand("app-a", spec({ web: ["default"] })),
		).toBe("");
		expect(
			getDokployNetworkConflictCommand("app-a", {
				services: { web: { image: "nginx" } },
			}),
		).toBe("");
	});

	it("warns when another app's same-named service is on dokploy-network", () => {
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ web, api: web, worker: ["default"] }),
		);
		const out = run(command, [
			row("app-b", "api", "app-b_default,dokploy-network"),
			row("app-b", "web", "app-b_default,dokploy-network"),
		]);
		expect(out).toContain('service called "api"');
		expect(out).toContain('service called "web"');
		expect(out.trim().split("\n")).toHaveLength(2);
	});

	it("warns when our dokploy-network service can reach their db", () => {
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ web, db: ["default"] }),
		);
		const out = run(command, [
			row("app-b", "db", "app-b_default,dokploy-network"),
		]);
		expect(out).toContain('service called "db"');
	});

	it("warns when their dokploy-network service can reach our service", () => {
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ api: web, worker: ["default"] }),
		);
		const out = run(command, [
			row("app-b", "api", "app-b_default"),
			row("app-b", "web", "app-b_default,dokploy-network"),
		]);
		expect(out).toContain('service called "api"');
	});

	it("stays quiet for apps that only share names off dokploy-network", () => {
		// Typical templates: one public service plus a private db in each app.
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ app: web, db: ["default"] }),
		);
		const out = run(command, [
			row("app-b", "app", "app-b_default,dokploy-network"),
			row("app-b", "app", "app-b_default,dokploy-network"),
			row("app-b", "db", "app-b_default"),
		]);
		expect(out).toBe("");
	});

	it("ignores our own containers and containers outside compose or stacks", () => {
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ web, api: web }),
		);
		const out = run(command, [
			row("app-a", "api", "app-a_default,dokploy-network"),
			row("", "", "dokploy-network"),
		]);
		expect(out).toBe("");
	});

	it("matches stack services and warns once per service name", () => {
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ web, api: web }),
		);
		const out = run(command, [
			row("app-b", "app-b_api", "dokploy-network"),
			row("app-c", "api", "app-c_default,dokploy-network"),
		]);
		expect(out).toContain(
			'another app on this server also has a service called "api"',
		);
		expect(out.trim().split("\n")).toHaveLength(1);
	});

	it("never fails the deploy when docker ps fails", () => {
		const command = getDokployNetworkConflictCommand(
			"app-a",
			spec({ web, api: web }),
		);
		expect(run(command, [], 1)).toBe("");
	});
});
