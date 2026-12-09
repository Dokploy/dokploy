import {
	getPostgresDataPath,
	POSTGRES_LEGACY_DATA_PATH,
} from "@dokploy/server/utils/databases/mount-path";
import { describe, expect, it } from "vitest";

const PG18_PATH = "/var/lib/postgresql/18/docker";

describe("getPostgresDataPath", () => {
	it("uses the Postgres 18 data directory for the official image", () => {
		expect(getPostgresDataPath("postgres:18")).toBe(PG18_PATH);
		expect(getPostgresDataPath("postgres:18.1-trixie")).toBe(PG18_PATH);
		expect(getPostgresDataPath("postgres:18-alpine")).toBe(PG18_PATH);
		expect(getPostgresDataPath("docker.io/library/postgres:18")).toBe(
			PG18_PATH,
		);
	});

	it("keeps the pre-18 data directory for older official images", () => {
		expect(getPostgresDataPath("postgres:17")).toBe(POSTGRES_LEGACY_DATA_PATH);
		expect(getPostgresDataPath("postgres:16.4-alpine")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
		expect(getPostgresDataPath("postgres:latest")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
	});

	it("follows the base image for postgis images", () => {
		expect(getPostgresDataPath("postgis/postgis:18-3.7")).toBe(PG18_PATH);
		expect(getPostgresDataPath("postgis/postgis:18-3.7-alpine")).toBe(
			PG18_PATH,
		);
		expect(getPostgresDataPath("postgis/postgis:17-3.5")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
	});

	it("follows the base image for pgvector images", () => {
		expect(getPostgresDataPath("pgvector/pgvector:pg18")).toBe(PG18_PATH);
		expect(getPostgresDataPath("pgvector/pgvector:pg18-trixie")).toBe(
			PG18_PATH,
		);
		expect(getPostgresDataPath("pgvector/pgvector:0.8.0-pg17")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
	});

	it("follows the base image for timescaledb images", () => {
		expect(getPostgresDataPath("timescale/timescaledb:latest-pg18")).toBe(
			PG18_PATH,
		);
		expect(getPostgresDataPath("timescale/timescaledb:2.20.0-pg17")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
	});

	it("leaves images with their own data directory on the pre-18 path", () => {
		// Enforces /var/lib/postgresql/data on purpose (see issue #4717).
		expect(
			getPostgresDataPath("ghcr.io/railwayapp-templates/postgres-ssl:18"),
		).toBe(POSTGRES_LEGACY_DATA_PATH);
		// Uses /home/postgres/pgdata.
		expect(getPostgresDataPath("timescale/timescaledb-ha:pg18")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
		expect(getPostgresDataPath("supabase/postgres:15.1.1.41")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
	});

	it("falls back to the pre-18 path when the tag carries no major version", () => {
		expect(getPostgresDataPath("postgis/postgis:latest")).toBe(
			POSTGRES_LEGACY_DATA_PATH,
		);
		expect(
			getPostgresDataPath(
				"postgis/postgis@sha256:0e5e2b9b4b9e0e4d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d",
			),
		).toBe(POSTGRES_LEGACY_DATA_PATH);
		expect(getPostgresDataPath("")).toBe(POSTGRES_LEGACY_DATA_PATH);
	});
});
