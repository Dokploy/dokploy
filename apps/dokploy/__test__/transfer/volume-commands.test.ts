import {
	getBindVolumeDevice,
	parseVolumeMetadata,
	volumeCreateCommand,
	volumeImportCommand,
} from "@dokploy/server/services/transfer";
import { describe, expect, it } from "vitest";

const inspected = JSON.stringify({
	Driver: "local",
	Labels: {
		"com.docker.compose.project": "app-abc123",
		"com.docker.compose.volume": "storage_test",
	},
	Name: "app-abc123_storage_test",
	Options: { type: "none", o: "bind", device: "/etc/dokploy/a b" },
});

describe("transfer volume commands", () => {
	it("parses driver, labels and options from docker volume inspect", () => {
		expect(parseVolumeMetadata(`${inspected}\n`)).toEqual({
			driver: "local",
			labels: {
				"com.docker.compose.project": "app-abc123",
				"com.docker.compose.volume": "storage_test",
			},
			options: { type: "none", o: "bind", device: "/etc/dokploy/a b" },
		});
	});

	it("handles null labels/options and invalid output", () => {
		expect(
			parseVolumeMetadata('{"Driver":"local","Labels":null,"Options":null}'),
		).toEqual({ driver: "local", labels: null, options: null });
		expect(parseVolumeMetadata("not json")).toEqual({});
	});

	it("recreates the volume with the same driver, options and labels", () => {
		const command = volumeCreateCommand(
			"app-abc123_storage_test",
			parseVolumeMetadata(inspected),
		).replaceAll(String.fromCharCode(92), "");
		expect(command).toContain("docker volume create");
		expect(command).toContain("--driver local");
		expect(command).toContain("--opt type=none");
		expect(command).toContain("--opt o=bind");
		expect(command).toContain("--opt 'device=/etc/dokploy/a b'");
		expect(command).toContain("--label com.docker.compose.project=app-abc123");
		expect(command).toContain("--label com.docker.compose.volume=storage_test");
		expect(
			command.trimEnd().endsWith("app-abc123_storage_test >/dev/null"),
		).toBe(true);
	});

	it("creates a plain volume when there is no metadata", () => {
		expect(volumeCreateCommand("vol")).toBe(
			"docker volume create vol >/dev/null",
		);
	});

	it("import creates the volume only if missing, then extracts into it", () => {
		const command = volumeImportCommand("vol", {
			driver: "local",
			labels: { "com.docker.compose.project": "app-abc123" },
			options: null,
		});
		expect(command).toMatch(
			/^\(docker volume inspect vol >\/dev\/null 2>&1 \|\| docker volume create .* vol >\/dev\/null\) && docker run --rm -i -v vol:\/data alpine tar -xzf -/,
		);
		expect(command).not.toContain("/:/host");
	});

	it("extracts a bind-backed volume into its host directory, creating it first", () => {
		const command = volumeImportCommand(
			"vol",
			parseVolumeMetadata(inspected),
		).replaceAll(String.fromCharCode(92), "");
		expect(command).toContain("|| docker volume create");
		expect(command).toContain(
			`&& docker run --rm -i -v /:/host alpine sh -c 'mkdir -p "$1" && tar -xzf - --numeric-owner -C "$1"' sh '/host/etc/dokploy/a b'`,
		);
		expect(command).not.toContain("-v vol:/data");
	});

	it("does not write through a read-only bind volume", () => {
		const command = volumeImportCommand("vol", {
			driver: "local",
			options: { type: "none", o: "bind,ro", device: "/srv/data" },
		}).replaceAll(String.fromCharCode(92), "");
		expect(command).toContain("--opt o=bind,ro");
		expect(command).toContain("/host/srv/data");
		expect(command).not.toContain("-v vol:/data");
	});

	it("only treats local bind volumes with an absolute device as host-backed", () => {
		expect(
			getBindVolumeDevice({
				driver: "local",
				options: { type: "none", o: "rbind,ro", device: "/srv/data" },
			}),
		).toBe("/srv/data");
		expect(
			getBindVolumeDevice({ options: { o: "bind", device: "/srv/data" } }),
		).toBe("/srv/data");
		expect(
			getBindVolumeDevice({
				driver: "local",
				options: { type: "tmpfs", device: "tmpfs", o: "size=10m" },
			}),
		).toBeNull();
		expect(
			getBindVolumeDevice({
				driver: "local",
				options: { type: "nfs", o: "addr=10.0.0.1,rw", device: ":/exports" },
			}),
		).toBeNull();
		expect(
			getBindVolumeDevice({
				driver: "rexray",
				options: { o: "bind", device: "/srv/data" },
			}),
		).toBeNull();
		expect(getBindVolumeDevice({})).toBeNull();
	});
});
