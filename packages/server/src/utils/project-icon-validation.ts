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

const isImageData = (value: string) =>
	/^data:image\/[a-z0-9.+-]+[;,]/i.test(value);

// Templates and older versions store the logo of a service as image data, which only ever ends up in an <img>.
export const serviceIconSchema = z
	.string()
	.trim()
	.max(2 * 1024 * 1024, { message: "Icon must be less than 2MB" })
	.refine(
		(value) => isImageData(value) || projectIconSchema.safeParse(value).success,
		{ message: "Use a link that starts with https://" },
	);

export const editedServiceIconSchema = (savedIcon: string) =>
	z.string().superRefine((value, ctx) => {
		if (value === savedIcon) return;
		const result = serviceIconSchema.safeParse(value);
		for (const { message } of result.error?.issues ?? []) {
			ctx.addIssue({ code: "custom", message });
		}
	});
