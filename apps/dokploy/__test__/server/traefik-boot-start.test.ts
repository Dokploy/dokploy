import { execFileSync } from "node:child_process";
import {
	enableTraefikBootStart,
	getTraefikBootStartCheckCommand,
	getTraefikBootStartInstallCommand,
} from "@dokploy/server";
import { describe, expect, it } from "vitest";

// The script the host runs: what follows `sh -c "` up to the closing quote.
const hostCommand = (command: string) => {
	const match = command.match(/ -- sh -c "(.*)"$/);
	if (!match?.[1]) {
		throw new Error(`no host command in: ${command}`);
	}
	return match[1];
};

describe("getTraefikBootStartInstallCommand", () => {
	const command = getTraefikBootStartInstallCommand();

	it("runs in the host's namespaces from a privileged helper", () => {
		expect(command).toMatch(
			/^docker run --rm --privileged --pid=host \S+ nsenter -t 1 -m -u -i -n -- sh -c "/,
		);
	});

	it("hands the host the same unit as remote server setup, without sudo", () => {
		const decoded = execFileSync(
			"sh",
			["-c", hostCommand(command).replace(/ \| sh$/, "")],
			{ encoding: "utf8" },
		);
		expect(
			decoded.startsWith(`SUDO_CMD=""\n${enableTraefikBootStart()}\n`),
		).toBe(true);
	});

	it("fails when the timer did not end up enabled and active", () => {
		const decoded = execFileSync(
			"sh",
			["-c", hostCommand(command).replace(/ \| sh$/, "")],
			{ encoding: "utf8" },
		);
		expect(decoded).toContain(
			"systemctl is-enabled --quiet dokploy-traefik.timer",
		);
		expect(decoded).toContain(
			"systemctl is-active --quiet dokploy-traefik.timer",
		);
		expect(decoded.trimEnd()).toMatch(/exit 1\n\s*fi\n\s*fi$/);
	});

	it("decodes to a valid shell script", () => {
		const decoded = execFileSync(
			"sh",
			["-c", hostCommand(command).replace(/ \| sh$/, "")],
			{ encoding: "utf8" },
		);
		expect(() =>
			execFileSync("sh", ["-n"], { input: decoded, encoding: "utf8" }),
		).not.toThrow();
	});

	it("only passes base64 inside the double quotes", () => {
		const encoded = hostCommand(command).match(
			/^echo (\S+) \| base64 -d \| sh$/,
		);
		expect(encoded?.[1]).toMatch(/^[A-Za-z0-9+/=]+$/);
	});
});

describe("getTraefikBootStartCheckCommand", () => {
	const command = getTraefikBootStartCheckCommand();

	it("mounts the host's unit directory read-only and unprivileged", () => {
		expect(command).toContain(
			"--mount type=bind,source=/etc/systemd/system,target=/host-systemd,readonly",
		);
		expect(command).not.toContain("--privileged");
	});

	it("looks for the timer, which only units from #6265 have", () => {
		expect(command).toContain("test -f /host-systemd/dokploy-traefik.timer");
	});

	it("treats a timer that is not enabled as missing, so a failed install is retried", () => {
		expect(command).toContain(
			"test -L /host-systemd/timers.target.wants/dokploy-traefik.timer",
		);
	});
});
