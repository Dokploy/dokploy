import { TRPCError } from "@trpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
	provider: {} as Record<string, unknown>,
}));

vi.mock("@dokploy/server/services/gitlab", () => ({
	findGitlabById: vi.fn(async () => ({ ...store.provider })),
	updateGitlab: vi.fn(async (_id: string, values: Record<string, unknown>) => {
		store.provider = { ...store.provider, ...values };
	}),
}));

const {
	getGitlabBranches,
	getGitlabRepositories,
	testGitlabConnection,
	validateGitlabProvider,
} = await import("@dokploy/server/utils/providers/gitlab");

const GITLAB_ID = "gitlab-1";

const makeProject = (id: number, fullPath = "team/sub", kind = "group") => ({
	id,
	name: `repo-${id}`,
	path_with_namespace: `${fullPath}/repo-${id}`,
	namespace: { full_path: fullPath, kind, path: fullPath.split("/").at(-1)! },
});

const createDeferred = () => {
	let resolve!: () => void;
	const promise = new Promise<void>((res) => {
		resolve = res;
	});
	return { promise, resolve };
};

describe("GitLab pagination and simple projects payload", () => {
	beforeEach(() => {
		store.provider = {
			gitlabId: GITLAB_ID,
			gitlabUrl: "https://gitlab.example.com/",
			gitlabInternalUrl: null,
			applicationId: "app-id",
			secret: "app-secret",
			accessToken: "access-token",
			refreshToken: "refresh-token",
			expiresAt: Math.floor(Date.now() / 1000) + 3600,
			groupName: "team",
		};
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("uses simple=true and fetches pages in bounded concurrent batches in order", async () => {
		const requestedUrls: string[] = [];
		const gates = new Map<number, ReturnType<typeof createDeferred>>();
		let inFlight = 0;
		let maxInFlight = 0;

		for (let p = 2; p <= 6; p++) {
			gates.set(p, createDeferred());
		}

		const fetchMock = vi.fn(async (url: string) => {
			requestedUrls.push(url);
			const page = Number.parseInt(
				new URL(url).searchParams.get("page") ?? "1",
				10,
			);

			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			if (page > 1) {
				await gates.get(page)?.promise;
			}
			inFlight--;

			return Response.json([makeProject(page)], {
				headers: { "x-total-pages": "6" },
			});
		});

		vi.stubGlobal("fetch", fetchMock);

		const pending = getGitlabRepositories(GITLAB_ID);
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

		gates.get(5)?.resolve();
		gates.get(4)?.resolve();
		gates.get(3)?.resolve();
		gates.get(2)?.resolve();
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
		gates.get(6)?.resolve();

		const repos = await pending;

		expect(repos.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(repos[0]).toEqual({
			id: 1,
			name: "repo-1",
			url: "team/sub/repo-1",
			owner: { username: "sub" },
		});
		expect(maxInFlight).toBe(4);
		expect(
			requestedUrls.every(
				(u) => new URL(u).searchParams.get("simple") === "true",
			),
		).toBe(true);
	});

	it("propagates errors and stops fetching later batches", async () => {
		const fetchMock = vi.fn(async (url: string) => {
			const page = Number.parseInt(
				new URL(url).searchParams.get("page") ?? "1",
				10,
			);
			if (page === 2) {
				return new Response(null, {
					status: 500,
					statusText: "Internal Server Error",
				});
			}
			return Response.json([makeProject(page)], {
				headers: { "x-total-pages": "6" },
			});
		});

		vi.stubGlobal("fetch", fetchMock);

		await expect(getGitlabRepositories(GITLAB_ID)).rejects.toSatisfy(
			(error: unknown) =>
				error instanceof TRPCError &&
				error.message === "Failed to fetch repositories: Internal Server Error",
		);
		expect(fetchMock).toHaveBeenCalledTimes(5);
	});

	it("falls back to sequential pagination when x-total-pages is absent or above 200", async () => {
		const withNextHeader = vi.fn(async (url: string) => {
			const page = Number.parseInt(
				new URL(url).searchParams.get("page") ?? "1",
				10,
			);
			return Response.json(
				[
					{
						id: `b-${page}`,
						name: `branch-${page}`,
						commit: { id: "sha" },
					},
				],
				{ headers: { "x-next-page": page < 2 ? "2" : "" } },
			);
		});
		vi.stubGlobal("fetch", withNextHeader);

		const branches = await getGitlabBranches({
			gitlabId: GITLAB_ID,
			id: 42,
			owner: "team",
			repo: "app",
		});
		expect(branches.map((b) => b.name)).toEqual(["branch-1", "branch-2"]);
		expect(withNextHeader).toHaveBeenCalledTimes(2);

		const withTotalOnly = vi.fn(async (url: string) => {
			const page = Number.parseInt(
				new URL(url).searchParams.get("page") ?? "1",
				10,
			);
			return Response.json(
				Array.from({ length: 100 }, (_, idx) => ({
					id: `t${page}-${idx}`,
					name: `branch-${page}-${idx}`,
					commit: { id: "sha" },
				})),
				{ headers: { "x-total": "200" } },
			);
		});
		vi.stubGlobal("fetch", withTotalOnly);

		const totalOnlyBranches = await getGitlabBranches({
			gitlabId: GITLAB_ID,
			id: 42,
			owner: "team",
			repo: "app",
		});
		expect(totalOnlyBranches).toHaveLength(200);
		expect(withTotalOnly).toHaveBeenCalledTimes(2);

		let inFlight = 0;
		let maxInFlight = 0;
		const aboveLimit = vi.fn(async (url: string) => {
			const page = Number.parseInt(
				new URL(url).searchParams.get("page") ?? "1",
				10,
			);
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await Promise.resolve();
			inFlight--;
			return Response.json(
				[
					{
						id: `l-${page}`,
						name: `branch-${page}`,
						commit: { id: "sha" },
					},
				],
				{
					headers: {
						"x-total-pages": "201",
						"x-next-page": page < 2 ? "2" : "",
					},
				},
			);
		});
		vi.stubGlobal("fetch", aboveLimit);

		const aboveLimitBranches = await getGitlabBranches({
			gitlabId: GITLAB_ID,
			id: 42,
			owner: "team",
			repo: "app",
		});
		expect(aboveLimitBranches.map((b) => b.name)).toEqual([
			"branch-1",
			"branch-2",
		]);
		expect(maxInFlight).toBe(1);
		expect(aboveLimit).toHaveBeenCalledTimes(2);

		const withoutHeaders = vi.fn(async (url: string) => {
			const page = Number.parseInt(
				new URL(url).searchParams.get("page") ?? "1",
				10,
			);
			const count = page === 1 ? 100 : 2;
			return Response.json(
				Array.from({ length: count }, (_, idx) => ({
					id: `p${page}-${idx}`,
					name: `branch-${page}-${idx}`,
					commit: { id: "sha" },
				})),
			);
		});
		vi.stubGlobal("fetch", withoutHeaders);

		const shortPageBranches = await getGitlabBranches({
			gitlabId: GITLAB_ID,
			id: 42,
			owner: "team",
			repo: "app",
		});
		expect(shortPageBranches).toHaveLength(102);
		expect(withoutHeaders).toHaveBeenCalledTimes(2);
	});

	it("uses simple=true for testGitlabConnection and keeps full payload for validateGitlabProvider", async () => {
		const requestedUrls: string[] = [];

		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				requestedUrls.push(url);
				return Response.json(
					[
						makeProject(1, "alice", "user"),
						makeProject(2, "team/app", "group"),
					],
					{ headers: { "x-total-pages": "1" } },
				);
			}),
		);

		expect(
			await testGitlabConnection({ gitlabId: GITLAB_ID, groupName: "team" }),
		).toBe(1);
		expect(new URL(requestedUrls[0]!).searchParams.get("simple")).toBe("true");

		const full = await validateGitlabProvider(store.provider as any);
		expect(full).toHaveLength(2);
		expect(new URL(requestedUrls[1]!).searchParams.get("simple")).toBeNull();
	});
});
