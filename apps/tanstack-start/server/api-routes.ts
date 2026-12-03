export const apiRoutes = [
	{ nextPath: "/api/[...trpc]", load: () => import("@/pages/api/[...trpc]") },
	{
		nextPath: "/api/auth/[...all]",
		load: () => import("@/pages/api/auth/[...all]"),
	},
	{
		nextPath: "/api/connect/[token]",
		load: () => import("@/pages/api/connect/[token]"),
	},
	{
		nextPath: "/api/deploy/[refreshToken]",
		load: () => import("@/pages/api/deploy/[refreshToken]"),
	},
	{
		nextPath: "/api/deploy/compose/[refreshToken]",
		load: () => import("@/pages/api/deploy/compose/[refreshToken]"),
	},
	{
		nextPath: "/api/deploy/github",
		load: () => import("@/pages/api/deploy/github"),
	},
	{ nextPath: "/api/health", load: () => import("@/pages/api/health") },
	{
		nextPath: "/api/providers/gitea/authorize",
		load: () => import("@/pages/api/providers/gitea/authorize"),
	},
	{
		nextPath: "/api/providers/gitea/callback",
		load: () => import("@/pages/api/providers/gitea/callback"),
	},
	{
		nextPath: "/api/providers/gitea/helper",
		load: () => import("@/pages/api/providers/gitea/helper"),
	},
	{
		nextPath: "/api/providers/github/setup",
		load: () => import("@/pages/api/providers/github/setup"),
	},
	{
		nextPath: "/api/providers/github/webhook",
		load: () => import("@/pages/api/providers/github/webhook"),
	},
	{
		nextPath: "/api/providers/gitlab/authorize",
		load: () => import("@/pages/api/providers/gitlab/authorize"),
	},
	{
		nextPath: "/api/providers/gitlab/callback",
		load: () => import("@/pages/api/providers/gitlab/callback"),
	},
	{
		nextPath: "/api/stripe/webhook",
		load: () => import("@/pages/api/stripe/webhook"),
	},
	{
		nextPath: "/api/trpc/[trpc]",
		load: () => import("@/pages/api/trpc/[trpc]"),
	},
];
