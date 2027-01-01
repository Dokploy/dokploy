import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { useDeployment } from "~/components/dashboard/project/use-deployment";

const list = "/?service=app&tab=deployments";
const detail = `${list}&deployment=run`;

const setup = async (entry: string) => {
	const router = createRouter({
		routeTree: createRootRoute(),
		isServer: false,
		origin: "http://localhost",
		history: createMemoryHistory({ initialEntries: ["/source", entry] }),
	});
	await router.load();
	return router;
};

let router: Awaited<ReturnType<typeof setup>>;

vi.mock("@tanstack/react-router", async (original) => ({
	...(await original<typeof import("@tanstack/react-router")>()),
	useRouter: () => router,
	getRouteApi: () => ({
		useSearch: () => router.state.location.search,
		useNavigate: () => router.navigate,
	}),
}));

describe("deployment history", () => {
	it("adds a detail entry and closes back to the original list", async () => {
		router = await setup(list);
		await useDeployment().setDeployment("run");
		const { history } = router;
		expect(history.location.href).toBe(detail);
		history.back();
		expect(history.location.href).toBe(list);
		history.forward();
		expect(history.location.href).toBe(detail);
		await router.load();
		await useDeployment().setDeployment();
		expect(history.location.href).toBe(list);
		history.back();
		expect(history.location.href).toBe("/source");
	});

	it("replaces direct links on close without losing the source page", async () => {
		router = await setup(detail);
		await useDeployment().setDeployment();
		expect(router.history.location.href).toBe(list);
		router.history.back();
		expect(router.history.location.href).toBe("/source");
	});
});
