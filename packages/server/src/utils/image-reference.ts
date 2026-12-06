export interface ImageReferenceParts {
	name: string;
	tag: string | null;
}

/**
 * Split an image reference at its tag separator. A colon before the first
 * slash belongs to the registry host (for example, `registry:5000/repo`) and
 * is not a tag separator.
 */
export function splitImageReference(
	dockerImage: string,
): ImageReferenceParts {
	const firstSlashIndex = dockerImage.indexOf("/");
	const lastColonIndex = dockerImage.lastIndexOf(":");

	if (
		lastColonIndex === -1 ||
		(firstSlashIndex !== -1 && lastColonIndex < firstSlashIndex)
	) {
		return { name: dockerImage, tag: null };
	}

	return {
		name: dockerImage.substring(0, lastColonIndex),
		tag: dockerImage.substring(lastColonIndex + 1),
	};
}
