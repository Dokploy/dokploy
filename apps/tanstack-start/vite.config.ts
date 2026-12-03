import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const dokployApp = path.resolve(import.meta.dirname, "../dokploy");
const serverPkg = path.resolve(
	import.meta.dirname,
	"../../packages/server/src",
);
const shim = (file: string) =>
	path.resolve(import.meta.dirname, "src/shims", file);

const wsPaths = [
	"/drawer-logs",
	"/docker-container-logs",
	"/docker-container-terminal",
	"/listen-deployment",
	"/listen-docker-stats-monitoring",
	"/terminal",
	"/sandbox-exec",
];

// Next inlines NEXT_PUBLIC_* at build time; components read them via process.env.
const nextPublicEnv = () => {
	const env = {
		...loadEnv("production", dokployApp, "NEXT_PUBLIC_"),
		...loadEnv("production", import.meta.dirname, "NEXT_PUBLIC_"),
	};
	const referenced = new Set<string>();
	const scan = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) scan(full);
			else if (/\.tsx?$/.test(entry.name)) {
				for (const match of fs
					.readFileSync(full, "utf8")
					.matchAll(/process\.env\.(NEXT_PUBLIC_\w+)/g)) {
					if (match[1]) referenced.add(match[1]);
				}
			}
		}
	};
	for (const dir of ["components", "hooks", "lib", "utils"]) {
		scan(path.join(dokployApp, dir));
	}
	scan(path.join(import.meta.dirname, "src"));
	return Object.fromEntries(
		[...referenced].map((key) => [
			`process.env.${key}`,
			JSON.stringify(process.env[key] ?? env[key] ?? ""),
		]),
	);
};

export default defineConfig(({ command }) => ({
	plugins: [tanstackStart(), react(), tailwindcss()],
	publicDir: path.join(dokployApp, "public"),
	define: nextPublicEnv(),
	// The production SSR bundle is self-contained, so the image only ships the API server's dependencies.
	ssr: command === "build" ? { noExternal: true } : undefined,
	resolve: {
		// One QueryClient context for the router integration and the tRPC hooks.
		dedupe: ["@tanstack/react-query", "@tanstack/query-core"],
		alias: [
			{ find: /^next\/link$/, replacement: shim("next-link.tsx") },
			{ find: /^next\/router$/, replacement: shim("next-router.ts") },
			{ find: /^next\/navigation$/, replacement: shim("next-navigation.ts") },
			{ find: /^next\/head$/, replacement: shim("next-head.tsx") },
			{ find: /^next\/dynamic$/, replacement: shim("next-dynamic.tsx") },
			{ find: /^next\/script$/, replacement: shim("next-script.tsx") },
			{
				find: /^next\/font\/google$/,
				replacement: shim("next-font-google.ts"),
			},
			{ find: /^nextjs-toploader$/, replacement: shim("toploader.tsx") },
			{ find: /^@trpc\/next$/, replacement: shim("trpc-next.ts") },
			{
				find: /^~\//,
				replacement: `${path.resolve(import.meta.dirname, "src")}/`,
			},
			{ find: /^@\//, replacement: `${dokployApp}/` },
			{ find: /^@dokploy\/server\//, replacement: `${serverPkg}/` },
			{
				find: /^@dokploy\/server$/,
				replacement: path.join(serverPkg, "index.ts"),
			},
		],
	},
	server: {
		port: 5173,
		proxy: {
			"/api": {
				target: "http://localhost:3000",
				// better-auth rejects requests whose Origin isn't a trusted origin (:3000).
				headers: { origin: "http://localhost:3000" },
			},
			...Object.fromEntries(
				wsPaths.map((p) => [p, { target: "ws://localhost:3000", ws: true }]),
			),
		},
	},
}));
