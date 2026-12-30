import { z } from "zod";

const isHttpsUrl = (value: string) => {
	if (!/^https:\/\//i.test(value) || !URL.canParse(value)) return false;
	const { username, password } = new URL(value);
	return !username && !password;
};

// Every member of the organization loads this link, so uploads, data: URIs and
// relative paths into Dokploy itself are refused.
export const projectIconSchema = z
	.string()
	.trim()
	.max(2048, { message: "Icon link is too long" })
	.refine((value) => value === "" || isHttpsUrl(value), {
		message: "Use a link that starts with https://",
	});
