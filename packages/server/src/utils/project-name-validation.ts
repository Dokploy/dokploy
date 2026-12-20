import { z } from "zod";

const VALID_PROJECT_NAME_REGEX =
	/^[\p{L}\p{N}_-][\p{L}\p{N}\s_.-]*[\p{L}\p{N}_-]$/u;

export const projectNameSchema = z
	.string()
	.trim()
	.min(1, "Project name is required")
	.regex(VALID_PROJECT_NAME_REGEX, {
		message:
			"Project name must start and end with a letter, number, hyphen or underscore. Spaces are allowed in between.",
	})
	.refine((name) => !/^\d/.test(name), {
		message: "Project name cannot start with a number",
	});
