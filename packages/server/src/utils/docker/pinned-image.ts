import { TRPCError } from "@trpc/server";
import { z } from "zod";

// Accept a literal repository, optional tag and a lower-case SHA-256 digest.
// Split the path into components so a registry port is never parsed as a tag.
const pathPart = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;
const host =
	/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::[0-9]{1,5})?$/;

function repository(image: string) {
	if (image.length > 456 || /[^a-zA-Z0-9._:@/-]/.test(image)) return;
	const match = /^([^@]+)(?:@sha256:[a-f0-9]{64})?$/.exec(image);
	if (!match?.[1]) return;
	const name = match[1].replace(/:[\w][\w.-]{0,127}$/, "");
	if (name.length > 255) return;
	const parts = name.split("/");
	if (parts.length > 1 && parts[0]?.includes(":")) {
		if (!host.test(parts[0])) return;
		parts.shift();
	}
	if (parts.every((part) => pathPart.test(part))) return name;
}

export const pinnedDockerImage = z
	.string()
	.max(456)
	.regex(/@sha256:[a-f0-9]{64}$/)
	.refine((image) => !!repository(image), "Invalid Docker image reference")
	.describe(
		"Image in the configured repository, e.g. registry.example.com/team/app:sha-COMMIT@sha256:<64 lowercase hex digits>",
	);

export function assertPinnedImage(
	application: { sourceType: string | null; dockerImage: string | null },
	image: string,
) {
	if (
		application.sourceType !== "docker" ||
		!pinnedDockerImage.safeParse(image).success ||
		repository(image) !== repository(application.dockerImage ?? "")
	) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Expected a digest-pinned image from the application's configured Docker repository",
		});
	}
}
