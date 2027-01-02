// These packages declare optional peers for every framework, database and test runner they
// integrate with, and pnpm links whichever of them the workspace has (TanStack Start, Vitest,
// Prisma, SQLite...), which then ship in the production image. Dokploy loads none of them.
const unusedOptionalPeers = {
	"better-auth": [
		"@prisma/client",
		"@tanstack/react-start",
		"better-sqlite3",
		"drizzle-kit",
		"mysql2",
		"next",
		"pg",
		"prisma",
		"vitest",
	],
	"@better-auth/prisma-adapter": ["@prisma/client", "prisma"],
	"drizzle-orm": [
		"@electric-sql/pglite",
		"@prisma/client",
		"@types/pg",
		"better-sqlite3",
		"mysql2",
		"pg",
	],
	resend: ["@react-email/render"],
};

module.exports = {
	hooks: {
		readPackage(pkg) {
			for (const peer of unusedOptionalPeers[pkg.name] ?? []) {
				delete pkg.peerDependencies?.[peer];
				delete pkg.peerDependenciesMeta?.[peer];
			}
			return pkg;
		},
	},
};
