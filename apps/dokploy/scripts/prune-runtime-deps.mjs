// Trims a `pnpm deploy` output down to what the API server can load at runtime.
// pnpm installs every optional peer it can resolve (better-auth alone pulls in
// TanStack Start, Vitest, Next, Prisma and their build toolchains), so only
// packages reachable from the app's dependencies through dependencies,
// optionalDependencies and required peers are kept.
import fs from "node:fs";
import path from "node:path";

const appDir = path.resolve(process.argv[2] ?? ".");
const storeDir = path.join(appDir, "node_modules", ".pnpm");
const { dependencies = {} } = JSON.parse(
	fs.readFileSync(path.join(appDir, "package.json"), "utf8"),
);

const resolveFrom = (dir, name) => {
	for (let current = dir; ; current = path.dirname(current)) {
		const candidate = path.join(current, "node_modules", name);
		if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
		if (path.dirname(current) === current) return null;
	}
};

const runtimeDeps = (pkg) => {
	const names = new Set([
		...Object.keys(pkg.dependencies ?? {}),
		...Object.keys(pkg.optionalDependencies ?? {}),
	]);
	for (const name of Object.keys(pkg.peerDependencies ?? {})) {
		if (!pkg.peerDependenciesMeta?.[name]?.optional) names.add(name);
	}
	return names;
};

const reachable = new Set();
const queue = Object.keys(dependencies)
	.map((name) => resolveFrom(appDir, name))
	.filter(Boolean);
while (queue.length > 0) {
	const dir = queue.pop();
	if (reachable.has(dir)) continue;
	reachable.add(dir);
	const manifest = path.join(dir, "package.json");
	if (!fs.existsSync(manifest)) continue;
	for (const name of runtimeDeps(
		JSON.parse(fs.readFileSync(manifest, "utf8")),
	)) {
		const resolved = resolveFrom(dir, name);
		if (resolved) queue.push(resolved);
	}
}

const keep = new Set(
	[...reachable]
		.map((dir) => path.relative(storeDir, dir).split(path.sep)[0])
		.filter((entry) => entry && !entry.startsWith("..")),
);

let removed = 0;
for (const entry of fs.readdirSync(storeDir, { withFileTypes: true })) {
	if (!entry.isDirectory() || entry.name === "node_modules") continue;
	if (keep.has(entry.name)) continue;
	fs.rmSync(path.join(storeDir, entry.name), { recursive: true, force: true });
	removed++;
}

console.log(`Kept ${keep.size} packages, removed ${removed}`);
