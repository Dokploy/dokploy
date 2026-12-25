import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getMongoRestoreCommand } from "@dokploy/server/utils/restore/utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const bin = mkdtempSync(path.join(os.tmpdir(), "mongo-restore-"));

beforeAll(() => {
	writeFileSync(
		path.join(bin, "docker"),
		`#!/bin/bash
shift
while [ "$1" = -e ]; do export "$2"; shift 2; done
shift 2
exec "$@"
`,
		{ mode: 0o755 },
	);
	writeFileSync(
		path.join(bin, "mongorestore"),
		`#!/bin/sh
printf '%s\\n' "$@"
`,
		{ mode: 0o755 },
	);
});

afterAll(() => rmSync(bin, { recursive: true, force: true }));

describe("mongo restore", () => {
	it("restores the dump into the selected database", () => {
		const args = execSync(getMongoRestoreCommand("staging", "user", "pass"), {
			env: {
				...process.env,
				CONTAINER_ID: "container-id",
				PATH: `${bin}:${process.env.PATH}`,
			},
		})
			.toString()
			.trim()
			.split("\n");

		expect(args).not.toContain("--db");
		expect(args.join(" ")).toContain(
			"--nsFrom $db$.$collection$ --nsTo staging.$collection$",
		);
	});
});
