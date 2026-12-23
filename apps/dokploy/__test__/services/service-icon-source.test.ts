import {
	chmod,
	mkdir,
	mkdtemp,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Application } from "@dokploy/server/services/application";
import type { Compose } from "@dokploy/server/services/compose";
import * as processUtils from "@dokploy/server/utils/process/execAsync";
import {
	iconHrefs,
	MAX_ICON_BYTES,
	toIconDataUrl,
} from "@dokploy/server/utils/service-icon/image";
import {
	findSourceIcon,
	serviceCheckout,
} from "@dokploy/server/utils/service-icon/source";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svg =
	'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h8v8Z"/></svg>';
const expected = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
	"base64",
);

describe("favicon files", () => {
	let root: string;
	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "dokploy icons-"));
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await rm(root, { recursive: true, force: true });
	});
	async function put(name: string, content: string | Buffer) {
		const file = join(root, name);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, content);
	}
	const scan = () =>
		findSourceIcon({ root, directories: [root], serverId: null });

	it("prefers the service's build directory over the repository root", async () => {
		await put("favicon.png", png);
		await put("frontend/public/favicon.svg", svg);
		expect(
			await findSourceIcon({
				root,
				directories: [join(root, "frontend"), root],
				serverId: null,
			}),
		).toBe(expected);
		expect(await scan()).toBe(
			`data:image/png;base64,${png.toString("base64")}`,
		);
	});

	it("skips oversized and invalid files, including HTML posing as an icon", async () => {
		await put("favicon.svg", `<svg>${" ".repeat(MAX_ICON_BYTES)}</svg>`);
		await put("favicon.ico", "<html>Not found</html>");
		await put("src/app/icon.svg", svg);
		expect(await scan()).toBe(expected);
	});

	it("does not let oversized icons use up the image budget", async () => {
		const large = `<svg>${" ".repeat(MAX_ICON_BYTES)}</svg>`;
		await put("favicon.svg", large);
		await put("favicon.ico", large);
		await put("favicon.png", large);
		await put("public/favicon.svg", large);
		await put("src/app/icon.svg", svg);
		expect(await scan()).toBe(expected);
	});

	it("keeps scanning past a file it cannot open", async () => {
		await put("favicon.svg", svg);
		await chmod(join(root, "favicon.svg"), 0);
		await put("public/favicon.svg", svg);
		expect(await scan()).toBe(expected);
	});

	it("reads a checkout whose Dokploy directory sits behind a symlink", async () => {
		await put("real/public/favicon.svg", svg);
		await symlink(join(root, "real"), join(root, "linked"));
		const linked = join(root, "linked");
		expect(
			await findSourceIcon({
				root: linked,
				directories: [linked],
				serverId: null,
			}),
		).toBe(expected);
	});

	it("reads several large icons and sources without hitting the output cap", async () => {
		const ico = Buffer.alloc(MAX_ICON_BYTES - 1024);
		for (const name of ["favicon.ico", "public/favicon.ico"])
			await put(name, ico);
		for (const name of ["index.html", "public/index.html", "src/index.html"])
			await put(name, `<!-- ${"x".repeat(120_000)} -->`);
		await put("static/favicon.svg", svg);
		expect(await scan()).toBe(expected);
	});

	it("prefers the app's declared icon to a monorepo root favicon", async () => {
		await put("favicon.png", png);
		await put("ui/index.html", '<link href="/product.svg" rel="icon">');
		await put("ui/public/product.svg", svg);
		expect(
			await findSourceIcon({
				root,
				directories: [join(root, "ui"), root],
				serverId: null,
			}),
		).toBe(expected);
	});

	it("resolves local HTML links and TSX declarations without executing source", async () => {
		await put("public/mark.svg", svg);
		await put(
			"index.html",
			'<link rel="shortcut icon" href="/mark.svg?version=3#dark">',
		);
		expect(await scan()).toBe(expected);
		await rm(join(root, "index.html"));
		await put(
			"src/routes/__root.tsx",
			'links: [{href: "/mark.svg", rel: "icon"}]',
		);
		expect(await scan()).toBe(expected);
	});

	it("ignores links outside the checkout, symlinked files and symlinked directories", async () => {
		await put("shared/favicon.svg", svg);
		await put(
			"app/index.html",
			'<link rel=icon href="../shared/favicon.svg"><link rel=icon href="https://cdn.example.com/mark.svg">',
		);
		const app = join(root, "app");
		await symlink(join(root, "shared"), join(app, "public"));
		await symlink(join(root, "shared/favicon.svg"), join(app, "favicon.svg"));
		expect(
			await findSourceIcon({ root: app, directories: [app], serverId: null }),
		).toBeNull();
	});

	it("runs the same bounded probes over SSH and quotes paths with spaces", async () => {
		await put("index.html", '<link rel=icon href="brand logo.svg">');
		await put("public/brand logo.svg", svg);
		const remote = vi
			.spyOn(processUtils, "execAsyncRemote")
			.mockImplementation(async (_, command, __, input) =>
				processUtils.execFileAsync("sh", ["-c", command], { input }),
			);
		expect(
			await findSourceIcon({ root, directories: [root], serverId: "builder" }),
		).toBe(expected);
		expect(remote).toHaveBeenCalledTimes(2);
		expect(remote.mock.calls[0]?.[0]).toBe("builder");
	});
});

describe("service checkout selection", () => {
	it("uses the Docker context on the separate build server, then the Dockerfile directory", () => {
		const root = "/etc/dokploy/applications/web/code";
		expect(
			serviceCheckout({
				applicationId: "a",
				appName: "web",
				sourceType: "github",
				serverId: "prod",
				buildServerId: "builder",
				buildPath: "/apps",
				buildType: "dockerfile",
				dockerfile: "images/Dockerfile",
				dockerContextPath: "/apps/ui",
			} as Application),
		).toEqual({
			root,
			serverId: "builder",
			directories: [`${root}/apps/ui`, `${root}/apps/images`, root],
		});
	});
	it("handles Compose in a subdirectory and excludes source-less deployments", () => {
		const root = "/etc/dokploy/compose/web/code";
		expect(
			serviceCheckout({
				composeId: "c",
				appName: "web",
				sourceType: "git",
				serverId: "prod",
				composePath: "./ui/compose.yml",
			} as Compose),
		).toEqual({ root, serverId: "prod", directories: [`${root}/ui`, root] });
		expect(serviceCheckout({ sourceType: "docker" } as Application)).toBeNull();
		expect(serviceCheckout({ sourceType: "raw" } as Compose)).toBeNull();
	});
});

describe("favicon formats", () => {
	it("recognizes ICO data without trusting an extension", () => {
		const header = Buffer.from(
			"00000100010001010000010020000000000016000000",
			"hex",
		);
		header.writeUInt32LE(png.length, 14);
		const ico = Buffer.concat([header, png]);
		expect(toIconDataUrl(ico)).toBe(
			`data:image/x-icon;base64,${ico.toString("base64")}`,
		);
		expect(toIconDataUrl(header)).toBeNull();
	});
	it("skips active SVG content and accepts XML declarations", () => {
		expect(toIconDataUrl(Buffer.from('<svg onload="run()"/>'))).toBeNull();
		expect(
			toIconDataUrl(Buffer.from("<svg><script>run()</script></svg>")),
		).toBeNull();
		expect(
			toIconDataUrl(Buffer.from(`<?xml version="1.0"?><!-- icon -->${svg}`)),
		).toMatch(/^data:image\/svg\+xml;/);
	});
	it("only collects actual icon links and decodes HTML entities", () => {
		expect(
			iconHrefs(
				'<!-- <link rel=icon href="old"> --><link rel="preload" href="main"><link href="/logo?a=1&amp;b=2" REL="SHORTCUT ICON">',
			),
		).toEqual(["/logo?a=1&b=2"]);
	});
});
