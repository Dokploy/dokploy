import { isBlockedAdminAuthPath } from "@dokploy/server/utils/admin-auth-paths";
import { admin } from "better-auth/plugins";
import { describe, expect, it } from "vitest";

const adminPaths = Object.values(admin().endpoints).map(
	(endpoint) => endpoint.path as string,
);

describe("isBlockedAdminAuthPath", () => {
	it("only leaves impersonation open in cloud", () => {
		expect(
			adminPaths.filter((path) => !isBlockedAdminAuthPath(path, true)).sort(),
		).toEqual(["/admin/impersonate-user", "/admin/stop-impersonating"]);
	});

	it("blocks every admin endpoint when self-hosted", () => {
		expect(adminPaths.length).toBeGreaterThan(0);
		expect(
			adminPaths.filter((path) => !isBlockedAdminAuthPath(path, false)),
		).toEqual([]);
	});

	it("ignores paths outside the admin plugin", () => {
		expect(isBlockedAdminAuthPath("/sign-in/email", false)).toBe(false);
	});
});
