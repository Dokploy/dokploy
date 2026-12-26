/**
 * Docker repository name: lowercase alphanumerics separated by the separators
 * the distribution reference accepts — one `.`, one or two `_`, or one or more
 * `-` (`my..project`, `my._project` and `my___project` are rejected by Docker).
 */
export const REGISTRY_IMAGE_NAME_REGEX =
	/^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;

export const REGISTRY_IMAGE_NAME_MESSAGE =
	"Image name can only contain lowercase letters, numbers, dots, underscores and hyphens";

export const isValidRegistryImageName = (value: string) =>
	REGISTRY_IMAGE_NAME_REGEX.test(value);
