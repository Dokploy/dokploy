const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/**
 * Checks if the given avatar value represents a solid color in hexadecimal format.
 *
 * @param value Avatar value to check.
 *
 * @return True if the avatar is a solid color, false otherwise.
 */
export function isSolidColorAvatar(value?: string | null) {
	return (
		(value?.startsWith("#") && HEX_COLOR.test(value)) ||
		value?.startsWith("color:") ||
		false
	);
}

/**
 * Builds an image source for a solid color avatar: a 1x1 SVG filled with the color.
 * Passing it to the avatar image keeps Radix's load handling, so the initials
 * fallback is hidden once it loads, the same as for any other avatar.
 *
 * @param value Avatar value.
 *
 * @return A data URL for a solid color avatar, or undefined for any other value.
 */
export function getSolidColorAvatarSrc(value?: string | null) {
	const color = value?.startsWith("color:")
		? value.slice("color:".length)
		: value;

	if (!color || !HEX_COLOR.test(color)) return undefined;

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="${color}"/></svg>`;

	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Gets the avatar type for form selection (RadioGroup value).
 *
 * @param value Avatar value.
 *
 * @return "upload" for base64 images, "color" for solid colors, or the original value for other types.
 */
export function getAvatarType(value?: string | null) {
	if (!value) return "";

	if (value.startsWith("data:")) return "upload";
	if (isSolidColorAvatar(value)) return "color";

	return value;
}

/**
 * Gets the avatar value to store after an option is selected in the form.
 * The "upload" and "color" options only open a picker; the picked file or
 * color sets the avatar, so selecting them keeps the current one.
 *
 * @param selected RadioGroup value that was selected.
 * @param current Avatar value currently in the form.
 *
 * @return The avatar value to store.
 */
export function getAvatarFromSelection(
	selected: string,
	current?: string | null,
) {
	if (selected === "upload" || selected === "color") return current ?? "";

	return selected;
}
