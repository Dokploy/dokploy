import type { VaultProviderAssignment } from "@dokploy/server/db/schema";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => ({ db: {} }));

import {
	pruneVaultAssignments,
	sanitizeVaultAssignments,
} from "@dokploy/server/services/vault-provider";

const scope = [
	{
		projectId: "p1",
		environments: [{ environmentId: "e1" }, { environmentId: "e2" }],
	},
];

describe("sanitizeVaultAssignments", () => {
	it("drops assignments for deleted projects", () => {
		expect(
			sanitizeVaultAssignments(
				[
					{ projectId: "p1", environmentIds: [] },
					{ projectId: "gone", environmentIds: [] },
				],
				scope,
			),
		).toEqual([{ projectId: "p1", environmentIds: [] }]);
	});

	it("removes deleted environments from a scoped assignment", () => {
		expect(
			sanitizeVaultAssignments(
				[{ projectId: "p1", environmentIds: ["e1", "gone"] }],
				scope,
			),
		).toEqual([{ projectId: "p1", environmentIds: ["e1"] }]);
	});

	it("drops a scoped assignment instead of widening it to all environments", () => {
		expect(
			sanitizeVaultAssignments(
				[{ projectId: "p1", environmentIds: ["gone"] }],
				scope,
			),
		).toEqual([]);
	});
});

describe("pruneVaultAssignments", () => {
	const dialect = new PgDialect();
	const paramsOf = (where: SQL) => dialect.sqlToQuery(where).params;

	const makeTx = (
		rows: {
			vaultProviderId: string;
			organizationId: string;
			assignments: VaultProviderAssignment[];
		}[],
	) => {
		const writes: { id: unknown; assignments: unknown }[] = [];
		const tx = {
			query: {
				vaultProvider: {
					findMany: async ({ where }: { where: SQL }) =>
						rows.filter((r) => paramsOf(where).includes(r.organizationId)),
				},
				projects: { findMany: async () => scope },
			},
			update: () => ({
				set: ({ assignments }: { assignments: unknown }) => ({
					where: async (where: SQL) => {
						writes.push({ id: paramsOf(where)[0], assignments });
					},
				}),
			}),
		} as unknown as Parameters<typeof pruneVaultAssignments>[0];
		return { tx, writes };
	};

	it("rewrites only the owning org's stale providers, by their own id", async () => {
		const stale = [
			{ projectId: "p1", environmentIds: ["e1", "gone"] },
			{ projectId: "gone", environmentIds: [] },
		];
		const { tx, writes } = makeTx([
			{
				vaultProviderId: "other-org",
				organizationId: "org-b",
				assignments: stale,
			},
			{
				vaultProviderId: "clean",
				organizationId: "org-a",
				assignments: [{ projectId: "p1", environmentIds: [] }],
			},
			{ vaultProviderId: "stale", organizationId: "org-a", assignments: stale },
		]);
		await pruneVaultAssignments(tx, "org-a");
		expect(writes).toEqual([
			{
				id: "stale",
				assignments: [{ projectId: "p1", environmentIds: ["e1"] }],
			},
		]);
	});

	it("leaves clean providers untouched", async () => {
		const { tx, writes } = makeTx([
			{
				vaultProviderId: "v1",
				organizationId: "org-a",
				assignments: [{ projectId: "p1", environmentIds: ["e2"] }],
			},
		]);
		await pruneVaultAssignments(tx, "org-a");
		expect(writes).toEqual([]);
	});
});
