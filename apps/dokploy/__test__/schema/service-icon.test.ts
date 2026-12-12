import {
	apiCreateApplication,
	apiCreateCompose,
	apiUpdateApplication,
	apiUpdateCompose,
} from "@dokploy/server/db/schema";
import { describe, expect, it } from "vitest";

describe("service icon inputs", () => {
	it.each([
		[
			"application",
			apiCreateApplication,
			apiUpdateApplication,
			"applicationId",
		],
		["compose", apiCreateCompose, apiUpdateCompose, "composeId"],
	] as const)(
		"keeps the detected %s icon read-only",
		(_, create, update, id) => {
			const autoIcon = "data:image/png;base64,auto";
			const icon = "data:image/png;base64,manual";
			const input = { name: "web", environmentId: "env", description: "" };
			expect(create.parse({ ...input, autoIcon })).not.toHaveProperty(
				"autoIcon",
			);
			expect(update.parse({ [id]: "web", icon, autoIcon })).toEqual({
				[id]: "web",
				icon,
			});
		},
	);
});
