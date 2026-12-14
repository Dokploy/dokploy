import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	demo: true,
	getConfig: vi.fn(),
	getDockerEvents: vi.fn(),
}));

vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/constants")>()),
	get IS_DEMO() {
		return mocks.demo;
	},
}));
vi.mock("@dokploy/server/index", () => ({
	assertServerAccess: vi.fn(),
	getConfig: mocks.getConfig,
	getDockerEvents: mocks.getDockerEvents,
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(),
}));

const { dockerRouter } = await import("@/server/api/routers/docker");
const { createTRPCRouter, publicProcedure } = await import("@/server/api/trpc");

const secret = "demo-test-secret";
const date = new Date("2026-01-01");
const certificate = {
	name: "Demo certificate",
	privateKey: secret,
	server: { metricsConfig: { server: { port: 3001, token: secret } } },
	createdAt: date,
};
const write = vi.fn(() => true);
const readLogs = vi.fn(() => secret);
const readVolumeFile = vi.fn(() => secret);
const permissions = { envVars: { read: true, write: true } };

const router = createTRPCRouter({
	certificates: createTRPCRouter({
		all: publicProcedure.query(() => [certificate]),
	}),
	compose: createTRPCRouter({
		readLogs: publicProcedure.query(readLogs),
		one: publicProcedure.query(() => ({
			name: "Demo Compose",
			env: `APP_SECRET=${secret}`,
		})),
	}),
	docker: dockerRouter,
	dockerVolume: createTRPCRouter({
		readVolumeFile: publicProcedure.query(readVolumeFile),
	}),
	project: createTRPCRouter({
		create: publicProcedure.mutation(write),
	}),
	settings: createTRPCRouter({
		demo: publicProcedure.query(() => ({ password: "public-demo-password" })),
	}),
	user: createTRPCRouter({
		getPermissions: publicProcedure.query(() => permissions),
	}),
});
const context = {
	user: { id: "demo-user", role: "owner" },
	session: { activeOrganizationId: "demo-org" },
} as never;
const caller = router.createCaller(context);

describe("demo API boundary", () => {
	it("masks nested sensitive fields before the result reaches serialization", async () => {
		const data = await caller.certificates.all();

		expect(data).toEqual([
			{
				name: certificate.name,
				privateKey: "********",
				server: {
					metricsConfig: { server: { port: 3001, token: "********" } },
				},
				createdAt: date,
			},
		]);
		expect(JSON.stringify(data)).not.toContain(secret);
		expect(certificate.privateKey).toBe(secret);
	});

	it("omits secret values from the HTTP response body", async () => {
		const response = await fetchRequestHandler({
			endpoint: "/api/trpc",
			req: new Request("http://localhost/api/trpc/certificates.all"),
			router,
			createContext: () => context,
		});

		expect(response.status).toBe(200);
		const body = await response.text();
		expect(body).toContain("Demo certificate");
		expect(body).not.toContain(secret);
	});

	it("keeps permission flags and masks service env values on the wire", async () => {
		await expect(caller.user.getPermissions()).resolves.toEqual(permissions);

		const response = await fetchRequestHandler({
			endpoint: "/api/trpc",
			req: new Request("http://localhost/api/trpc/compose.one"),
			router,
			createContext: () => context,
		});

		expect(response.status).toBe(200);
		const body = await response.text();
		expect(body).toContain('"env":"APP_SECRET=********"');
		expect(body).not.toContain(secret);
	});

	it("returns Docker metadata without inspect commands, environment or labels", async () => {
		mocks.getConfig.mockResolvedValue({
			Name: "/demo-redis",
			Args: ["-c", `redis-server --requirepass ${secret}`],
			Config: {
				Image: "redis:8",
				Env: [`PASSWORD=${secret}`],
				Cmd: [secret],
				Labels: { arbitrary: secret },
			},
			NetworkSettings: { Networks: { demo: { IPAddress: "10.0.0.2" } } },
		});

		const data = await caller.docker.getConfig({ containerId: "demo-redis" });

		expect(data).toMatchObject({
			Name: "/demo-redis",
			Image: "redis:8",
			NetworkSettings: { Networks: { demo: { IPAddress: "10.0.0.2" } } },
		});
		expect(JSON.stringify(data)).not.toContain(secret);
	});

	it("masks exec commands and label values in Docker events", async () => {
		mocks.getDockerEvents.mockResolvedValue({
			events: [
				{
					Type: "container",
					Action: `exec_start: sh -c PGPASSWORD=${secret} pg_dump`,
					Actor: {
						ID: "demo-db-id",
						Attributes: {
							name: "demo-db",
							image: "postgres:16",
							"traefik.http.middlewares.auth.basicauth.users": secret,
						},
					},
					time: 1,
					status: `exec_start: sh -c PGPASSWORD=${secret} pg_dump`,
				},
			],
			fetchedAt: "2026-01-01T00:00:00.000Z",
		});

		const data = await caller.docker.getEvents({ minutes: 15 });

		expect(data.events).toEqual([
			{
				Type: "container",
				Action: "exec_start: ********",
				Actor: {
					ID: "demo-db-id",
					Attributes: { name: "demo-db", image: "postgres:16" },
				},
				time: 1,
			},
		]);
		expect(JSON.stringify(data)).not.toContain(secret);
	});

	it("rejects writes and raw log reads before handlers run", async () => {
		await expect(caller.project.create()).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "This is a read-only demo instance.",
		});
		await expect(caller.compose.readLogs()).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Hidden in demo mode",
		});
		expect(write).not.toHaveBeenCalled();
		expect(readLogs).not.toHaveBeenCalled();
	});

	it("rejects a Docker volume file read before accessing the file", async () => {
		await expect(caller.dockerVolume.readVolumeFile()).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Hidden in demo mode",
		});
		expect(readVolumeFile).not.toHaveBeenCalled();
	});

	it("keeps the public demo autofill exception", async () => {
		await expect(caller.settings.demo()).resolves.toEqual({
			password: "public-demo-password",
		});
	});

	it("preserves regular instance responses and writes", async () => {
		mocks.demo = false;
		try {
			await expect(caller.certificates.all()).resolves.toEqual([certificate]);
			await expect(caller.project.create()).resolves.toBe(true);
		} finally {
			mocks.demo = true;
		}
	});
});
