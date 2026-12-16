import { z } from "zod";

// Client-safe: the dialog imports this file.
export const sharedEnvName = z
	.string()
	.regex(
		/^[a-z0-9][a-z0-9_-]{0,63}$/,
		"Use lowercase letters, digits, - and _ (max 64)",
	);
