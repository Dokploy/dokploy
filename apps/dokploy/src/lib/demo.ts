export const DEMO_EDITING_MESSAGE = "Editing is disabled in demo mode";
export const DEMO_READ_ONLY_MESSAGE = "This is a read-only demo instance.";
export const DEMO_HIDDEN_FILE_MESSAGE = "This file is hidden in demo mode.";
export const DEMO_TERMINAL_MESSAGE = "Terminal is not accessible in demo mode.";
export const DEMO_CLOUD_URL = "https://app.dokploy.com";
export const DEMO_SELF_HOST_URL = "https://dokploy.com";

export const isDemoReadOnlyError = (error: unknown) =>
	error instanceof Error && error.message.includes(DEMO_READ_ONLY_MESSAGE);
