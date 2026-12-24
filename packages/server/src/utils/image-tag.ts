export const VALID_IMAGE_TAG_REGEX = /^\w[\w.-]{0,127}$/;

// A colon only starts the tag after the last slash, before it is a registry port.
export const withImageTag = (image: string, tag: string) =>
	`${image.replace(/@.*$/, "").replace(/:[^:/]*$/, "")}:${tag}`;
