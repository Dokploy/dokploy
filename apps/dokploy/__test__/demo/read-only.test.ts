import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => ({ demo: true, auditDenied: vi.fn() }));

vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/constants")>()),
	get IS_DEMO() {
		return mocks.demo;
	},
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			webServerSettings: {
				findFirst: async () => ({ serverIp: "203.0.113.7" }),
			},
			server: { findMany: async () => [{ ipAddress: "198.51.100.20" }] },
		},
	},
}));
vi.mock("@/server/api/utils/audit-denied", () => ({
	auditDeniedProcedure: mocks.auditDenied,
}));
vi.mock("@dokploy/server/wss/utils", () => ({
	getPublicIpWithFallback: async () => "203.0.113.7",
}));

const { createTRPCRouter, publicProcedure } = await import("@/server/api/trpc");
const { hideServerDetailsInSocket } = await import(
	"@/server/api/utils/demo-privacy"
);

const secret = "demo-test-secret";
const write = vi.fn(() => true);
const readLogs = vi.fn(() => secret);
const getUpdateData = vi.fn(() => ({ updateAvailable: false }));
const readFile = vi.fn(() => "file");
const privateKey =
	"-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END PRIVATE KEY-----";

const router = createTRPCRouter({
	compose: createTRPCRouter({
		readLogs: publicProcedure.query(readLogs),
		one: publicProcedure.query(() => ({ env: `APP_SECRET=${secret}` })),
	}),
	project: createTRPCRouter({
		create: publicProcedure.mutation(write),
	}),
	server: createTRPCRouter({
		info: publicProcedure.query(() => ({
			ip: "203.0.113.7",
			url: "http://203.0.113.7:3000",
			domain: "web-203-0-113-7.traefik.me",
			remote: "ssh root@198.51.100.20",
			other: "203.0.113.70 and 10.203.0.113.7",
			certificate: {
				privateKey,
				certificateData: "-----BEGIN CERTIFICATE-----",
			},
		})),
		fails: publicProcedure.query(() => {
			throw new Error("connect ECONNREFUSED 198.51.100.20:22");
		}),
		readFile: publicProcedure
			.input(z.object({ path: z.string() }))
			.query(readFile),
	}),
	settings: createTRPCRouter({
		getUpdateData: publicProcedure.mutation(getUpdateData),
		readTraefikEnv: publicProcedure.query(readFile),
	}),
	ai: createTRPCRouter({
		getModels: publicProcedure
			.input(z.object({ apiUrl: z.string(), apiKey: z.string() }))
			.query(readFile),
	}),
	admin: createTRPCRouter({
		getAgentSettings: publicProcedure.query(() => ({
			url: "https://dokploy.example.com/api/agent/metrics",
			token: "agent-secret-token",
			interval: 60,
		})),
	}),
	cluster: createTRPCRouter({
		addManager: publicProcedure.query(() => ({
			command:
				"docker swarm join --token SWMTKN-1-faketoken-notreal 203.0.113.7:2377",
		})),
	}),
	sandbox: createTRPCRouter({
		readFile: publicProcedure
			.input(z.object({ sandboxId: z.string(), path: z.string() }))
			.query(readFile),
	}),
	docker: createTRPCRouter({
		getConfig: publicProcedure.query(() => ({
			Name: "/dokploy",
			Config: {
				Image: "dokploy/dokploy",
				Env: ["DATABASE_URL=postgres://u:p@db/x?a=b", "TOKEN=agent-token"],
			},
		})),
		readContainerFile: publicProcedure
			.input(z.object({ containerId: z.string(), path: z.string() }))
			.query(readFile),
	}),
	dockerVolume: createTRPCRouter({
		listVolumeFiles: publicProcedure
			.input(z.object({ volumeName: z.string(), path: z.string() }))
			.query(readFile),
		readVolumeFile: publicProcedure
			.input(z.object({ volumeName: z.string(), path: z.string() }))
			.query(readFile),
	}),
});
const caller = router.createCaller({
	user: { id: "demo-user", role: "admin" },
	session: { activeOrganizationId: "demo-org" },
} as never);

describe("demo mode", () => {
	it("rejects writes before the handler runs", async () => {
		await expect(caller.project.create()).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "This is a read-only demo instance.",
		});
		expect(write).not.toHaveBeenCalled();
		expect(mocks.auditDenied).not.toHaveBeenCalled();
	});

	it("returns reads unchanged", async () => {
		await expect(caller.compose.readLogs()).resolves.toBe(secret);
		await expect(caller.compose.one()).resolves.toEqual({
			env: `APP_SECRET=${secret}`,
		});
	});

	it("hides server IPs and private keys", async () => {
		await expect(caller.server.info()).resolves.toEqual({
			ip: "***.***.***.***",
			url: "http://***.***.***.***:3000",
			domain: "web-***-***-***-***.traefik.me",
			remote: "ssh root@***.***.***.***",
			other: "203.0.113.70 and 10.203.0.113.7",
			certificate: {
				privateKey: "********",
				certificateData: "-----BEGIN CERTIFICATE-----",
			},
		});
		await expect(caller.server.fails()).rejects.toThrow(
			"connect ECONNREFUSED ***.***.***.***:22",
		);
	});

	it("hides swarm join tokens", async () => {
		await expect(caller.cluster.addManager()).resolves.toEqual({
			command: "docker swarm join --token ******** ***.***.***.***:2377",
		});
	});

	it("refuses to read acme.json", async () => {
		for (const path of [
			"/etc/dokploy/traefik/dynamic/acme.json",
			"/etc/dokploy/traefik/dynamic/acme.json/.",
			"/etc/dokploy/traefik/dynamic//acme.json/",
			"dynamic/../dynamic/ACME.json",
		]) {
			await expect(caller.server.readFile({ path })).rejects.toMatchObject({
				code: "FORBIDDEN",
			});
		}
		expect(readFile).not.toHaveBeenCalled();
		await expect(caller.server.readFile({ path: "/etc/hosts" })).resolves.toBe(
			"file",
		);
	});

	it("refuses to list or read container, volume and sandbox files", async () => {
		readFile.mockClear();
		await expect(
			caller.docker.readContainerFile({
				containerId: "c1",
				path: "/etc/hosts",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			caller.dockerVolume.listVolumeFiles({
				volumeName: "new-volume",
				path: "/",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			caller.dockerVolume.readVolumeFile({ volumeName: "v1", path: "/data" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			caller.sandbox.readFile({ sandboxId: "s1", path: "/app/key.pem" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(readFile).not.toHaveBeenCalled();
	});

	it("refuses to call visitor URLs or read the Traefik env", async () => {
		readFile.mockClear();
		await expect(
			caller.ai.getModels({ apiUrl: "http://127.0.0.1:8080", apiKey: "x" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(caller.settings.readTraefikEnv()).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(readFile).not.toHaveBeenCalled();
	});

	it("masks container env values but keeps the rest of the config", async () => {
		await expect(caller.docker.getConfig()).resolves.toEqual({
			Name: "/dokploy",
			Config: {
				Image: "dokploy/dokploy",
				Env: ["DATABASE_URL=********", "TOKEN=********"],
			},
		});
	});

	it("masks server IPs split between two log chunks", async () => {
		vi.useFakeTimers();
		try {
			const sent: string[] = [];
			const close = vi.fn();
			const ws = {
				send: (data: string) => sent.push(data),
				close,
				once: vi.fn(),
			};
			await hideServerDetailsInSocket(ws as never);

			ws.send("ready\nfrom 203.0.");
			expect(sent).toEqual(["ready\n"]);
			ws.send("113.7 ok\n");
			expect(sent.join("")).toBe("ready\nfrom ***.***.***.*** ok\n");

			ws.send("prompt> ");
			vi.advanceTimersByTime(100);
			expect(sent.at(-1)).toBe("prompt> ");

			ws.send("bye 198.51.100.20");
			ws.close();
			expect(sent.at(-1)).toBe("bye ***.***.***.***");
			expect(close).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	});

	it("masks the agent token but keeps the other settings", async () => {
		await expect(caller.admin.getAgentSettings()).resolves.toEqual({
			url: "https://dokploy.example.com/api/agent/metrics",
			token: "********",
			interval: 60,
		});
	});

	it("still allows the update check", async () => {
		await expect(caller.settings.getUpdateData()).resolves.toEqual({
			updateAvailable: false,
		});
	});

	it("allows writes when demo mode is off", async () => {
		mocks.demo = false;
		try {
			await expect(caller.project.create()).resolves.toBe(true);
			await expect(caller.server.info()).resolves.toMatchObject({
				ip: "203.0.113.7",
				certificate: { privateKey },
			});
		} finally {
			mocks.demo = true;
		}
	});
});
