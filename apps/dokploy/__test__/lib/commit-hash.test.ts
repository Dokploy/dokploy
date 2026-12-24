import { describe, expect, it } from "vitest";
import { getShortCommitHash } from "../../src/lib/commit-hash";

const HASH = "b721deb88e37eb9c52aba5c2bd98913b7a9bdcaf";

describe("getShortCommitHash", () => {
	it.each([`Commit: ${HASH}`, `Hash: ${HASH}`, ` Commit: ${HASH}\n`])(
		"shortens the hash in %j",
		(description) => {
			expect(getShortCommitHash(description)).toBe("b721deb");
		},
	);

	it.each([undefined, null, "", "Hash: ", "Hash: NEW COMMIT", "Manual deploy"])(
		"returns undefined for %j",
		(description) => {
			expect(getShortCommitHash(description)).toBeUndefined();
		},
	);
});
