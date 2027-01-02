import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ApplicationNested } from "@dokploy/server";
import { removeDomain, repairEmptyTraefikConfigs } from "@dokploy/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";

const remote = vi.hoisted(() => ({ content: "" }));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/process/execAsync")
	>()),
	execAsyncRemote: vi.fn(async (_serverId: string, command: string) => ({
		stdout: command.includes("my-app.yml") ? remote.content : "http: {}",
		stderr: "",
	})),
	writeFileRemote: vi.fn(
		async (_serverId: string, file: string, content: string) => {
			if (file.endsWith("my-app.yml")) remote.content = content;
		},
	),
}));

const router = { rule: "Host(`custom.test`)", service: "other@file" };
const service = {
	loadBalancer: { servers: [{ url: "http://my-app:3000" }] },
};

let cwd: string;
let dynamicPath: string;
const write = (file: string, content: string) =>
	fs.writeFileSync(path.join(dynamicPath, file), content);
const read = (file: string) =>
	fs.readFileSync(path.join(dynamicPath, file), "utf8");

beforeEach(() => {
	cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dokploy-traefik-"));
	dynamicPath = path.join(cwd, ".docker", "traefik", "dynamic");
	fs.mkdirSync(dynamicPath, { recursive: true });
	vi.spyOn(process, "cwd").mockReturnValue(cwd);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(cwd, { recursive: true, force: true });
});

describe("repairEmptyTraefikConfigs", () => {
	it.each([
		["empty routers and services", "http:\n  routers: {}\n  services: {}\n"],
		["a bare routers key", "http:\n  routers:\n"],
		["an empty http section", "http: {}\n"],
	])("removes an application file with only %s", (_name, content) => {
		write("my-app.yml", content);

		repairEmptyTraefikConfigs();

		expect(fs.readdirSync(dynamicPath)).toEqual([]);
	});

	it("drops only the empty section when the file has other settings", () => {
		write(
			"my-app.yml",
			stringify({ http: { routers: {}, services: { s: service } } }),
		);

		repairEmptyTraefikConfigs();

		expect(parse(read("my-app.yml"))).toEqual({
			http: { services: { s: service } },
		});
	});

	it("leaves valid, unreadable and non-Traefik files as they are", () => {
		const files = {
			"valid.yml":
				"# mine\nhttp:\n  routers:\n    r: { rule: Host(`a.test`) }\n",
			"broken.yml": "http: [\n",
			"empty.yml": "",
			"acme.json": "{}",
		};
		for (const [file, content] of Object.entries(files)) write(file, content);
		write("my-app.yml", "http:\n  routers: {}\n");

		repairEmptyTraefikConfigs();

		for (const [file, content] of Object.entries(files)) {
			expect(read(file)).toBe(content);
		}
		expect(fs.existsSync(path.join(dynamicPath, "my-app.yml"))).toBe(false);
	});

	it("does nothing when the folder does not exist yet", () => {
		fs.rmSync(dynamicPath, { recursive: true });

		expect(() => repairEmptyTraefikConfigs()).not.toThrow();
	});
});

describe.each([
	["local", null],
	["remote", "server-1"],
])(
	"removing the last domain next to a custom router (%s)",
	(_name, serverId) => {
		it("does not leave an empty services map", async () => {
			const content = stringify({
				http: {
					routers: {
						custom: router,
						"my-app-router-1": {
							rule: "Host(`a.test`)",
							service: "my-app-service-1",
						},
					},
					services: { "my-app-service-1": service },
				},
			});
			write("middlewares.yml", "http:\n  middlewares: {}\n");
			write("my-app.yml", content);
			remote.content = content;

			await removeDomain(
				{ appName: "my-app", serverId } as ApplicationNested,
				1,
			);

			expect(parse(serverId ? remote.content : read("my-app.yml"))).toEqual({
				http: { routers: { custom: router } },
			});
		});
	},
);
