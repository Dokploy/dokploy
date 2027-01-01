import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ApplicationNested, Domain } from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { manageDomain } from "@dokploy/server/utils/traefik/domain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";

let cwd: string;
const file = (name: string) =>
	path.join(cwd, ".docker/traefik/dynamic", `${name}.yml`);

beforeEach(() => {
	cwd = fs.mkdtempSync(path.join(os.tmpdir(), "preview-inherit-"));
	vi.spyOn(process, "cwd").mockReturnValue(cwd);
	vi.spyOn(db.query.applications, "findFirst").mockResolvedValue({
		appName: "source",
	} as never);
	fs.mkdirSync(path.dirname(file("x")), { recursive: true });
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(cwd, { recursive: true, force: true });
});

it("gives the preview the @file middlewares and tls options of its application", async () => {
	fs.writeFileSync(
		file("source"),
		stringify({
			http: {
				routers: {
					web: { entryPoints: ["web"], middlewares: ["ignored@file"] },
					secure: {
						entryPoints: ["websecure"],
						middlewares: ["redirect-source-1", "only-internal@file"],
						tls: { certResolver: "letsencrypt", options: "strict@file" },
					},
				},
			},
		}),
	);

	await manageDomain(
		{
			applicationId: "app-1",
			appName: "preview-source-abc123",
			redirects: [],
			security: [],
		} as unknown as ApplicationNested,
		{
			host: "preview.example.com",
			path: "/",
			port: 80,
			https: true,
			enabled: true,
			certificateType: "none",
			domainType: "preview",
			uniqueConfigKey: 1,
			middlewares: ["own@file"],
		} as unknown as Domain,
	);

	const { routers } = parse(
		fs.readFileSync(file("preview-source-abc123"), "utf8"),
	).http;
	const secure = routers["preview-source-abc123-router-websecure-1"];
	expect(secure.middlewares).toEqual(["only-internal@file", "own@file"]);
	expect(secure.tls).toEqual({ options: "strict@file" });
	expect(routers["preview-source-abc123-router-1"].middlewares).toEqual([
		"redirect-to-https",
	]);
});
