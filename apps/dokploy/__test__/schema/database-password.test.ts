import { DATABASE_PASSWORD_REGEX } from "@dokploy/server/db/schema/utils";
import { expect, it } from "vitest";

it("allows the same database password characters", () => {
	const ascii = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i));
	expect(ascii.filter((c) => DATABASE_PASSWORD_REGEX.test(c)).join("")).toBe(
		"#%&()*+,-.0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~",
	);
});
