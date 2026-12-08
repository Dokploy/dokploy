import { execFileSync } from "node:child_process";
import {
	getBuildComposeCommand,
	getDokployNetworkConflictCommand,
} from "@dokploy/server/utils/builders/compose";
import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/utils/docker/domain", () => ({
	writeDomainsToCompose: vi.fn().mockResolvedValue(""),
	renderDomainsToCompose: vi
		.fn()
		.mockResolvedValue({ command: "", spec: null }),
}));

const container = (
	project: string,
	service: string,
	networks: string,
	swarmService = "",
) => [project, service, swarmService, networks].join("|");

const swarmService = (
	namespace: string,
	name: string,
	networkIds: string,
	replicas = "1",
) => [namespace, "", name, networkIds, replicas].join("|");

const run = (
	containers: string[],
	services: string[] = [],
	dockerFails = false,
) =>
	execFileSync(
		"bash",
		[
			"-c",
			`set -e
docker() {
	${dockerFails ? "return 1" : ""}
	case "$1 $2" in
		"ps "*) printf '%s\\n' "$CONTAINERS" ;;
		"service ls") [ -n "$SERVICES" ] && echo svc1 ;;
		"service inspect") printf '%s\\n' "$SERVICES" ;;
		"network inspect") echo netid1 ;;
	esac
}
${getDokployNetworkConflictCommand("app-a")}`,
		],
		{
			env: {
				...process.env,
				CONTAINERS: containers.join("\n"),
				SERVICES: services.join("\n"),
			},
			encoding: "utf8",
		},
	);

const on = "dokploy-network";
const lines = (out: string) => out.trim().split("\n").filter(Boolean);

describe("getDokployNetworkConflictCommand", () => {
	it("warns when another app's same-named service is on dokploy-network", () => {
		const out = run([
			container("app-a", "web", `app-a_default,${on}`),
			container("app-a", "api", `app-a_default,${on}`),
			container("app-a", "worker", "app-a_default"),
			container("app-b", "api", `app-b_default,${on}`),
			container("app-b", "web", `app-b_default,${on}`),
		]);
		expect(out).toContain('service called "api"');
		expect(out).toContain('service called "web"');
		expect(lines(out)).toHaveLength(2);
	});

	it("warns when our dokploy-network service can reach their db", () => {
		const out = run([
			container("app-a", "web", `app-a_default,${on}`),
			container("app-a", "db", "app-a_default"),
			container("app-b", "db", `app-b_default,${on}`),
		]);
		expect(out).toContain('service called "db"');
	});

	it("warns when their dokploy-network service can reach our service", () => {
		const out = run([
			container("app-a", "api", `app-a_default,${on}`),
			container("app-a", "worker", "app-a_default"),
			container("app-b", "api", "app-b_default"),
			container("app-b", "web", `app-b_default,${on}`),
		]);
		expect(out).toContain('service called "api"');
	});

	it("stays quiet for apps that only share names off dokploy-network", () => {
		const out = run([
			container("app-a", "app", `app-a_default,${on}`),
			container("app-a", "db", "app-a_default"),
			container("app-b", "app", `app-b_default,${on}`),
			container("app-b", "app", `app-b_default,${on}`),
			container("app-b", "db", "app-b_default"),
		]);
		expect(out).toBe("");
	});

	it("ignores containers outside compose projects or stacks", () => {
		const out = run([
			container("app-a", "web", `app-a_default,${on}`),
			container("app-a", "api", `app-a_default,${on}`),
			container("", "", on, "api"),
		]);
		expect(out).toBe("");
	});

	it("sees stack services running on other nodes", () => {
		const out = run(
			[
				container("app-a", "client", `app-a_default,${on}`),
				container("app-a", "api", "app-a_default"),
			],
			[swarmService("app-b", "app-b_api", "otherid,netid1,")],
		);
		expect(out).toContain('service called "api"');
	});

	it("checks our own stack services too", () => {
		const out = run(
			[container("app-b", "api", `app-b_default,${on}`)],
			[
				swarmService("app-a", "app-a_web", "netid1,"),
				swarmService("app-a", "app-a_api", "otherid,"),
			],
		);
		expect(out).toContain('service called "api"');
	});

	it("ignores stack services scaled to zero", () => {
		const containers = [container("app-a", "app", `app-a_default,${on}`)];
		const stack = (debugReplicas: string) => [
			swarmService("app-b", "app-b_app", "netid1,"),
			swarmService("app-b", "app-b_debug", "netid1,", debugReplicas),
		];
		expect(run(containers, stack("0"))).toBe("");
		expect(run(containers, stack("1"))).toContain('service called "app"');
	});

	it("only strips the stack prefix from swarm service names", () => {
		const out = run([
			container("app-a", "web", `app-a_default,${on}`),
			container("app-a", "api", `app-a_default,${on}`),
			container("app-b", "app-b_api", `app-b_default,${on}`),
		]);
		expect(out).toBe("");
	});

	it("warns once per service name", () => {
		const out = run([
			container("app-a", "web", `app-a_default,${on}`),
			container("app-a", "api", `app-a_default,${on}`),
			container("app-b", "api", `app-b_default,${on}`),
			container("app-c", "api", `app-c_default,${on}`),
		]);
		expect(lines(out)).toHaveLength(1);
	});

	it("never fails the deploy when docker fails", () => {
		expect(run([], [], true)).toBe("");
	});
});

describe("getBuildComposeCommand dokploy-network check", () => {
	const compose = {
		appName: "app-a",
		sourceType: "raw",
		command: "",
		composePath: "docker-compose.yml",
		composeType: "docker-compose",
		isolatedDeployment: false,
		randomize: false,
		suffix: "",
		serverId: null,
		env: "",
		mounts: [],
		domains: [],
		environment: { project: { env: "" }, env: "" },
	} as unknown as Parameters<typeof getBuildComposeCommand>[0];

	it("runs after the deploy command", async () => {
		const command = await getBuildComposeCommand(compose);
		expect(command.indexOf("docker service inspect")).toBeGreaterThan(
			command.indexOf('env -i PATH="$PATH"'),
		);
	});

	it("is skipped for isolated deployments", async () => {
		const command = await getBuildComposeCommand({
			...compose,
			isolatedDeployment: true,
		});
		expect(command).not.toContain("docker service inspect");
	});
});
