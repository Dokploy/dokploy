import fs from "node:fs";
import path from "node:path";
import esbuild, { type Plugin } from "esbuild";

const appDir = import.meta.dirname;

const isBare = (specifier: string) =>
	!specifier.startsWith(".") &&
	!path.isAbsolute(specifier) &&
	!specifier.startsWith("node:") &&
	!specifier.startsWith("@/") &&
	!specifier.startsWith("~/") &&
	!specifier.startsWith("@dokploy/server");

const runtimeDependencies = new Set(
	Object.keys(
		JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"))
			.dependencies ?? {},
	),
);

const packageName = (specifier: string) =>
	specifier.startsWith("@")
		? specifier.split("/").slice(0, 2).join("/")
		: (specifier.split("/")[0] ?? specifier);

/**
 * Only this app's `dependencies` stay external: they are what the Docker image
 * installs, everything else is bundled. A dependency is bundled too when the
 * importing workspace (e.g. packages/server) resolves a different version than
 * this app would, so the code runs against the same versions as in development.
 */
const externalizeRuntimeDependencies = (): Plugin => ({
	name: "externalize-runtime-dependencies",
	setup(build) {
		build.onResolve({ filter: /.*/ }, async (args) => {
			if (args.pluginData?.skip || !isBare(args.path) || !args.importer) return;
			const options = { kind: args.kind, pluginData: { skip: true } };
			const fromImporter = await build.resolve(args.path, {
				...options,
				resolveDir: args.resolveDir,
			});
			if (fromImporter.errors.length > 0 || fromImporter.external) {
				return { path: args.path, external: true };
			}
			if (!runtimeDependencies.has(packageName(args.path))) {
				return { path: fromImporter.path };
			}
			const fromApp = await build.resolve(args.path, {
				...options,
				resolveDir: appDir,
			});
			if (fromApp.errors.length > 0) {
				return { path: fromImporter.path };
			}
			const same =
				fs.realpathSync(fromImporter.path) === fs.realpathSync(fromApp.path);
			return same
				? { path: args.path, external: true }
				: { path: fromImporter.path };
		});
	},
});

await esbuild.build({
	entryPoints: {
		server: "server/server.ts",
		migration: "../dokploy/migration.ts",
		"wait-for-postgres": "../dokploy/wait-for-postgres.ts",
		"reset-password": "../dokploy/reset-password.ts",
		"reset-2fa": "../dokploy/reset-2fa.ts",
		"transfer-ownership": "../dokploy/transfer-ownership.ts",
		"migrate-auth-secret": "../dokploy/scripts/migrate-auth-secret.ts",
	},
	bundle: true,
	platform: "node",
	format: "esm",
	// Keeps dynamically imported modules (and their external deps) out of startup.
	splitting: true,
	chunkNames: "chunks/[name]-[hash]",
	target: "node18",
	outExtension: { ".js": ".mjs" },
	// Bundled CommonJS dependencies call require() for Node builtins.
	banner: {
		js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
	},
	minify: true,
	sourcemap: true,
	outdir: "dist-server",
	tsconfig: "tsconfig.json",
	plugins: [externalizeRuntimeDependencies()],
});
