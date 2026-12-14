import { describe, expect, it } from "vitest";
import {
	findOwner,
	type ServiceOwner,
	sumByProject,
} from "~/components/dashboard/monitoring/server/project-usage";

const owner = (
	projectId: string,
	serviceName: string,
	appName: string,
): ServiceOwner => ({
	projectId,
	projectName: projectId,
	environmentName: "production",
	serviceName,
	appName,
});

const owners = [
	owner("shop", "web", "shop-web-abc123"),
	owner("shop", "stack", "shop-stack-def456"),
	owner("blog", "compose", "blog-compose-ghi789"),
];

const container = (labels: { service?: string; project?: string }) => ({
	cpu: 1.5,
	memUsed: 100,
	...labels,
});

describe("findOwner", () => {
	it("matches a Swarm service by its app name", () => {
		const found = findOwner(container({ service: "shop-web-abc123" }), owners);
		expect(found?.serviceName).toBe("web");
	});

	it("matches a stack service by the app name prefix", () => {
		const found = findOwner(
			container({ service: "shop-stack-def456_worker" }),
			owners,
		);
		expect(found?.serviceName).toBe("stack");
	});

	it("matches a Compose container by its project label", () => {
		const found = findOwner(
			container({ project: "blog-compose-ghi789" }),
			owners,
		);
		expect(found?.projectId).toBe("blog");
	});

	it("prefers an exact app name over another service's prefix", () => {
		const found = findOwner(container({ service: "shop_web" }), [
			owner("blog", "short", "shop"),
			owner("shop", "web", "shop_web"),
		]);
		expect(found?.projectId).toBe("shop");
	});

	it("credits a preview deployment to its parent application", () => {
		const found = findOwner(
			container({ service: "preview-shop-web-abc123-x7Kq2p" }),
			owners,
		);
		expect(found?.serviceName).toBe("web");
		expect(
			findOwner(container({ service: "preview-other-app-x7Kq2p" }), owners),
		).toBe(undefined);
	});

	it("leaves containers Dokploy does not manage unmatched", () => {
		expect(findOwner(container({ service: "dokploy-traefik" }), owners)).toBe(
			undefined,
		);
		expect(findOwner(container({}), owners)).toBe(undefined);
		expect(
			findOwner(container({ service: "shop-web-abc123-other" }), owners),
		).toBe(undefined);
	});
});

describe("sumByProject", () => {
	it("adds up CPU and memory per project and skips unmatched containers", () => {
		const totals = sumByProject(
			[
				container({ service: "shop-web-abc123" }),
				container({ service: "shop-stack-def456_worker" }),
				container({ project: "blog-compose-ghi789" }),
				container({ service: "dokploy-traefik" }),
			],
			owners,
		);
		expect(totals).toEqual([
			{
				projectId: "shop",
				projectName: "shop",
				containers: 2,
				cpu: 3,
				memUsed: 200,
			},
			{
				projectId: "blog",
				projectName: "blog",
				containers: 1,
				cpu: 1.5,
				memUsed: 100,
			},
		]);
	});
});
