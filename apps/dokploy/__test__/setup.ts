import { vi } from "vitest";

// Test files share a worker process (isolate: false), so each one starts from the
// environment, fetch and module graph the first one saw.
const state = globalThis as {
	initialTestEnv?: NodeJS.ProcessEnv;
	initialFetch?: typeof fetch;
	sshPool?: unknown;
};
state.initialTestEnv ??= { ...process.env };
state.initialFetch ??= globalThis.fetch;
for (const key of Object.keys(process.env)) {
	if (!(key in state.initialTestEnv)) delete process.env[key];
}
Object.assign(process.env, state.initialTestEnv);
globalThis.fetch = state.initialFetch;
delete state.sshPool;
vi.restoreAllMocks();
vi.useRealTimers();
vi.resetModules();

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
