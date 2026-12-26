import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@dokploy/server/db", () => {
	const table = { findFirst: mocks.findFirst };
	return {
		db: {
			query: {
				compose: table,
				libsql: table,
				mariadb: table,
				mongo: table,
				mysql: table,
				postgres: table,
			},
		},
	};
});

import { findComposeById } from "@dokploy/server/services/compose";
import { findLibsqlById } from "@dokploy/server/services/libsql";
import { findMariadbById } from "@dokploy/server/services/mariadb";
import { findMongoById } from "@dokploy/server/services/mongo";
import { findMySqlById } from "@dokploy/server/services/mysql";
import { findPostgresById } from "@dokploy/server/services/postgres";

// The dashboard polls these lookups. A Date nested in the response never compares
// equal between two polls, so the open panel treats every poll as a change.
describe("backup destination returned with a service", () => {
	beforeEach(() => {
		mocks.findFirst.mockReset().mockResolvedValue({});
	});

	it.each([
		["compose", findComposeById],
		["libsql", findLibsqlById],
		["mariadb", findMariadbById],
		["mongo", findMongoById],
		["mysql", findMySqlById],
		["postgres", findPostgresById],
	])("leaves out createdAt for %s", async (_name, findById) => {
		await findById("id");

		const query = mocks.findFirst.mock.calls[0]?.[0];
		expect(query.with.backups.with.destination.columns).toMatchObject({
			createdAt: false,
		});
	});
});
