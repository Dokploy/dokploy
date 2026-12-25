function tagSeparator(image: string) {
	const colon = image.lastIndexOf(":");
	return colon > image.lastIndexOf("/") ? colon : -1;
}

export function extractImageName(image: string | null) {
	if (!image || typeof image !== "string") return null;
	const separator = tagSeparator(image);
	return separator === -1 ? image : image.slice(0, separator);
}

export function extractImageTag(
	image: string | null,
	defaultTag: string | null = "latest",
) {
	if (!image || typeof image !== "string") return null;
	const separator = tagSeparator(image);
	return separator === -1 ? defaultTag : image.slice(separator + 1);
}
