import { vi } from "vitest";

// Test files share a worker process (isolate: false), so each one starts from the
// environment, fetch and module graph the first one saw.
const state = globalThis as {
	initialTestEnv?: NodeJS.ProcessEnv;
	initialFetch?: typeof fetch;
};
state.initialTestEnv ??= { ...process.env };
state.initialFetch ??= globalThis.fetch;
for (const key of Object.keys(process.env)) {
	if (!(key in state.initialTestEnv)) delete process.env[key];
}
Object.assign(process.env, state.initialTestEnv);
globalThis.fetch = state.initialFetch;
vi.restoreAllMocks();
vi.useRealTimers();
vi.resetModules();

/**
 * Advisory locks need a real database. In tests they always succeed at once,
 * so the in-process half of the scale locks is what tests exercise.
 */
vi.mock("@dokploy/server/services/scaling/advisory-lock", () => {
	const lease = { release: async () => {}, isHeld: async () => true };
	return {
		acquireAdvisoryLock: vi.fn(async () => lease),
		withAdvisoryLock: vi.fn((_key: string, fn: () => Promise<unknown>) => fn()),
		isAdvisoryLockHeld: vi.fn(async () => false),
	};
});

/**
 * Mock the DB module so tests that import from @dokploy/server (barrel)
 * never open a real TCP connection to PostgreSQL (e.g. in CI where no DB runs).
 * Without this, loading the server barrel pulls in lib/auth and db, which
 * connect to localhost:5432 and cause ECONNREFUSED.
 */
vi.mock("@dokploy/server/db", () => {
	const chain = () => chain;
	chain.set = () => chain;
	chain.where = () => chain;
	chain.values = () => chain;
	chain.returning = () => Promise.resolve([{}]);
	chain.from = () => chain;
	chain.innerJoin = () => chain;
	// biome-ignore lint/suspicious/noThenProperty: the chain stands in for a query builder, which callers await.
	chain.then = (resolve: (value: unknown) => void) => {
		resolve([]);
	};

	const tableMock = {
		findFirst: vi.fn(() => Promise.resolve(undefined)),
		findMany: vi.fn(() => Promise.resolve([])),
		insert: vi.fn(() => Promise.resolve([{}])),
		update: vi.fn(() => chain),
		delete: vi.fn(() => chain),
	};

	return {
		db: {
			select: vi.fn(() => chain),
			insert: vi.fn(() => ({
				values: () => ({ returning: () => Promise.resolve([{}]) }),
			})),
			update: vi.fn(() => chain),
			delete: vi.fn(() => chain),
			query: new Proxy({} as Record<string, typeof tableMock>, {
				get: () => tableMock,
			}),
		},
		dbUrl: "postgres://mock:mock@localhost:5432/mock",
	};
});
