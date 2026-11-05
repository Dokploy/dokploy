import { rcompare } from "semver";
import { expect, it } from "vitest";
import { RAILPACK_VERSIONS } from "@/components/dashboard/application/build/show";

it("lists each Railpack version once, newest first for the Latest badge", () => {
	expect(RAILPACK_VERSIONS).toEqual(
		[...new Set(RAILPACK_VERSIONS)].sort(rcompare),
	);
});
