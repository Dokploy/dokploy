import { execSync, spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { uninstallCommand } from "@dokploy/server";
import { describe, expect, it } from "vitest";

const resolveBin = (name: string) =>
	execSync(`command -v ${name}`, { encoding: "utf8" }).trim();

interface Host {
	containers?: string[];
	onTraefikNetworks?: string[];
	services?: string[];
	nodes?: number;
	secrets?: string[];
	daemonDown?: boolean;
}

/**
 * PATH only holds shims, so the script can't reach the real docker, rm, sudo or
 * systemctl of the machine running the tests; they log their arguments instead.
 */
const runUninstall = (host: Host) => {
	const dir = mkdtempSync(path.join(tmpdir(), "dokploy-server-uninstall-"));
	const log = path.join(dir, "calls.log");
	const networkRemoved = path.join(dir, "network-removed");
	const networkGone = path.join(dir, "network-gone");
	const shim = (name: string, body: string) => {
		const file = path.join(dir, name);
		writeFileSync(file, `#!/bin/sh\n${body}\n`);
		chmodSync(file, 0o755);
	};
	const lines = (values: string[] = []) =>
		values.map((value) => `echo "${value}"`).join("; ") || ":";

	for (const tool of ["awk", "grep", "sort"]) {
		shim(tool, `exec ${resolveBin(tool)} "$@"`);
	}
	shim("id", "echo 0");
	shim("sleep", ":");
	for (const tool of ["rm", "sudo", "systemctl"]) {
		shim(tool, `echo "${tool} $*" >> "${log}"`);
	}
	shim(
		"docker",
		`echo "docker $*" >> "${log}"
case "$*" in
	"info") ${host.daemonDown ? "exit 1" : ":"} ;;
	"info --format"*) echo "true ${host.nodes ?? 1}" ;;
	"ps -a --filter network="*) ${lines(host.onTraefikNetworks)} ;;
	"ps -a --format"*) ${lines(host.containers)} ;;
	"ps -aq --filter label=com.docker.swarm.service.name=dokploy-agent") echo "agent-task" ;;
	"service ls --format"*) ${lines(host.services)} ;;
	"network rm dokploy-network") : > "${networkRemoved}" ;;
	"network inspect"*)
		# Like Docker, the network outlives its accepted removal for a while.
		[ -e "${networkGone}" ] && exit 1
		[ -e "${networkRemoved}" ] && : > "${networkGone}"
		echo "network-id"
		;;
	"container inspect dokploy-traefik --format"*) echo "bridge"; echo "dokploy-network" ;;
	"secret ls"*) ${lines(host.secrets)} ;;
	"network ls --filter scope=swarm"*)
		echo "ingress"
		[ -e "${networkGone}" ] || echo "dokploy-network"
		;;
esac`,
	);

	const { status, stderr } = spawnSync(
		resolveBin("bash"),
		["-c", uninstallCommand],
		{ encoding: "utf8", env: { ...process.env, PATH: dir } },
	);
	const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
	return { status, stderr, calls };
};

describe("uninstallCommand", () => {
	it("removes what setup installed and leaves an otherwise unused Swarm", () => {
		const { status, stderr, calls } = runUninstall({
			containers: ["dokploy-traefik", "dokploy-agent.1.abc"],
			onTraefikNetworks: ["dokploy-traefik", "dokploy-forward-auth.1.abc"],
			services: ["dokploy-agent", "dokploy-forward-auth"],
		});

		expect(stderr).toBe("");
		expect(status).toBe(0);
		expect(calls).toContain("docker rm -f dokploy-traefik");
		expect(calls).toContain("docker service rm dokploy-agent");
		expect(calls).toContain("docker network rm dokploy-network");
		expect(calls).toContain("docker rm -f agent-task");
		expect(calls.indexOf("docker rm -f agent-task")).toBeLessThan(
			calls.indexOf("docker swarm leave --force"),
		);
		expect(calls).toContain("rm -rf /etc/dokploy");
	});

	it.each<[string, Host, RegExp]>([
		[
			"the host runs the panel as a service",
			{ services: ["dokploy", "dokploy-traefik"] },
			/runs the Dokploy panel/,
		],
		[
			"the host runs a panel task without being a manager",
			{ containers: ["dokploy.1.abc"] },
			/runs the Dokploy panel/,
		],
		[
			"other containers are still routed by Traefik",
			{ onTraefikNetworks: ["dokploy-traefik", "my-app-web-1"] },
			/still use Dokploy's Traefik or network: my-app-web-1/,
		],
		[
			"the Docker daemon can't be inspected",
			{ daemonDown: true },
			/not responding/,
		],
	])("changes nothing when %s", (_name, host, message) => {
		const { status, stderr, calls } = runUninstall(host);

		expect(status).toBe(1);
		expect(stderr).toMatch(message);
		expect(
			calls.filter((call) =>
				/^(rm|systemctl) |^docker (rm|(service|network) rm|swarm leave)/.test(
					call,
				),
			),
		).toEqual([]);
	});

	it("keeps the network and the Swarm when the cluster has other nodes", () => {
		const { status, calls } = runUninstall({ nodes: 2 });

		expect(status).toBe(0);
		expect(calls).toContain("docker rm -f dokploy-traefik");
		expect(calls).not.toContain("docker network rm dokploy-network");
		expect(calls).not.toContain("docker swarm leave --force");
	});

	it("keeps a Swarm that still holds something of the user", () => {
		const { status, calls } = runUninstall({ secrets: ["secret-id"] });

		expect(status).toBe(0);
		expect(calls).toContain("docker network rm dokploy-network");
		expect(calls).not.toContain("docker swarm leave --force");
	});
});
