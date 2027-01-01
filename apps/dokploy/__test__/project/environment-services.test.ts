import { describe, expect, it } from "vitest";
import {
	describeResult,
	getEnvironmentServices,
	isInQueue,
	isStillQueued,
} from "@/components/dashboard/project/services";
import { getHealth } from "@/components/dashboard/projects/project-services";

type Environment = NonNullable<Parameters<typeof getEnvironmentServices>[0]>;

const base = { serverId: null, icon: null, mounts: [] };

const application = (overrides: Record<string, unknown> = {}) => ({
	...base,
	applicationId: "app",
	name: "web",
	createdAt: "2026-01-02",
	applicationStatus: "done",
	sourceType: "github",
	repository: null,
	gitlabRepository: null,
	bitbucketRepository: null,
	giteaRepository: null,
	azureDevopsRepository: null,
	dockerImage: null,
	domains: [],
	deployments: [],
	...overrides,
});

const environment = (overrides: Record<string, unknown> = {}) =>
	({
		environmentId: "env",
		applications: [],
		compose: [],
		postgres: [],
		mysql: [],
		mariadb: [],
		mongo: [],
		redis: [],
		libsql: [],
		...overrides,
	}) as unknown as Environment;

const services = (...applications: ReturnType<typeof application>[]) =>
	getEnvironmentServices(environment({ applications }));

describe("getEnvironmentServices", () => {
	it("is empty until the environment has loaded", () => {
		expect(getEnvironmentServices(undefined)).toEqual([]);
	});

	it("keeps the same order when the database returns rows in another one", () => {
		const first = application({ applicationId: "a" });
		const second = application({ applicationId: "b" });
		const oldest = application({ applicationId: "c", createdAt: "2026-01-01" });
		const ids = (list: ReturnType<typeof services>) => list.map((s) => s.id);

		expect(ids(services(second, first, oldest))).toEqual(["c", "a", "b"]);
		expect(ids(services(first, oldest, second))).toEqual(["c", "a", "b"]);
	});

	it("only names a source once a repository or image is picked", () => {
		expect(services(application())[0]?.source).toBeUndefined();
		expect(services(application({ repository: "shop" }))[0]?.source).toBe(
			"github",
		);
		expect(
			services(
				application({ sourceType: "docker", dockerImage: "nginx:1.29" }),
			)[0]?.source,
		).toBe("docker");
		expect(
			services(
				application({
					sourceType: "azure-devops",
					azureDevopsRepository: "shop",
				}),
			)[0]?.source,
		).toBe("azure-devops");
	});

	it("names Git URLs and uploads as the source of applications", () => {
		for (const sourceType of ["git", "drop"]) {
			expect(services(application({ sourceType }))[0]?.source).toBe(sourceType);
		}
	});

	it("reports a build start only while the latest deployment runs", () => {
		const startedAt = "2026-01-02T10:00:00Z";
		const buildStart = (status: string) =>
			services(application({ deployments: [{ status, startedAt }] }))[0]
				?.buildStartedAt;

		expect(buildStart("running")).toBe(startedAt);
		expect(buildStart("done")).toBeUndefined();
	});

	it("lists volumes before binds and files, named after what they mount", () => {
		const mount = {
			volumeName: null,
			hostPath: null,
			filePath: null,
			mountPath: "/data",
		};
		const [service] = services(
			application({
				mounts: [
					{ ...mount, type: "file", filePath: "app.conf" },
					{ ...mount, type: "bind", hostPath: "/srv/data" },
					{ ...mount, type: "volume", volumeName: "uploads" },
				],
			}),
		);

		expect(service?.volumes.map((v) => v.name)).toEqual([
			"uploads",
			"/srv/data",
			"app.conf",
		]);
	});

	it("includes databases with their own type and id", () => {
		const [service] = getEnvironmentServices(
			environment({
				redis: [
					{
						...base,
						redisId: "cache",
						name: "cache",
						createdAt: "2026-01-01",
						applicationStatus: "idle",
					},
				],
			}),
		);
		expect(service).toMatchObject({
			id: "cache",
			type: "redis",
			status: "idle",
		});
	});
});

describe("isStillQueued", () => {
	const at = (status: string, startedAt: string) =>
		services(
			application({
				applicationStatus: status,
				deployments: [{ status, startedAt }],
			}),
		)[0]!;
	const before = at("done", "2026-01-02T10:00:00Z");

	it("waits while the server still reports the previous deployment", () => {
		expect(isStillQueued(before, at("done", "2026-01-02T10:00:00Z"))).toBe(
			true,
		);
	});

	it("ends once the new deployment runs", () => {
		expect(isStillQueued(before, at("running", "2026-01-02T11:00:00Z"))).toBe(
			false,
		);
	});

	it("ends when the new deployment finished before anyone saw it run", () => {
		expect(isStillQueued(before, at("done", "2026-01-02T11:00:00Z"))).toBe(
			false,
		);
	});

	it("ends when the service is gone", () => {
		expect(isStillQueued(before, undefined)).toBe(false);
	});
});

describe("isInQueue", () => {
	const jobs = [
		{ data: { applicationId: "app" } },
		{ data: { composeId: "stack" } },
	] as unknown as Parameters<typeof isInQueue>[0];

	it.each(["app", "stack"])("finds the waiting job of %s", (id) => {
		expect(isInQueue(jobs, id)).toBe(true);
	});

	it("misses a service whose job was cancelled", () => {
		expect(isInQueue(jobs, "cancelled")).toBe(false);
	});
});

describe("describeResult", () => {
	it("says requested for deploys that only join the queue", () => {
		expect(describeResult("deploy", "application")).toBe("deploy requested");
		expect(describeResult("deploy", "compose")).toBe("deploy requested");
	});

	it("says what happened when the request finishes the work", () => {
		expect(describeResult("deploy", "postgres")).toBe("deployed");
		expect(describeResult("stop", "application")).toBe("stopped");
	});
});

describe("getHealth", () => {
	it("shows the most urgent status of a project", () => {
		const health = (...statuses: ("idle" | "running" | "done" | "error")[]) =>
			getHealth(statuses.map((status) => ({ status })));

		expect(health("done", "running", "error")).toBe("error");
		expect(health("idle", "done", "running")).toBe("running");
		expect(health("idle", "done")).toBe("done");
		expect(health()).toBe("idle");
	});
});
