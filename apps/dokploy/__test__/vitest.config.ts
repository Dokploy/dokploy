import path from "node:path";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

// *.real.test.ts run Docker, git and builders for real and take minutes, so they get their own command.
const realTests = "**/*.real.test.ts";
const onlyRealTests = process.env.VITEST_REAL === "true";

export default defineConfig({
	test: {
		include: onlyRealTests
			? [`__test__/${realTests}`]
			: ["__test__/**/*.test.ts"],
		exclude: [
			"**/node_modules/**",
			"**/dist/**",
			"**/.docker/**",
			...(onlyRealTests ? [] : [realTests]),
		],
		pool: "forks",
		// Reloading node_modules for every file was most of the run time; setup.ts
		// resets the module graph and env between files instead.
		isolate: false,
		// The first test of a file pays for importing @dokploy/server after resetModules.
		testTimeout: 20_000,
		setupFiles: [path.resolve(__dirname, "setup.ts")],
	},
	define: {
		"process.env": {
			NODE: "test",
			GITHUB_CLIENT_ID: "test",
			GITHUB_CLIENT_SECRET: "test",
			GOOGLE_CLIENT_ID: "test",
			GOOGLE_CLIENT_SECRET: "test",
		},
	},
	plugins: [
		tsconfigPaths({
			projects: [path.resolve(__dirname, "../tsconfig.json")],
		}),
	],
	resolve: {
		alias: {
			"@dokploy/server": path.resolve(
				__dirname,
				"../../../packages/server/src",
			),
			"@1password/sdk": path.resolve(
				__dirname,
				"../../../packages/server/node_modules/@1password/sdk",
			),
		},
	},
});
