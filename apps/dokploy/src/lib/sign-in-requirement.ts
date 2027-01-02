export const SIGN_IN_REQUIREMENT_PATH = "/sign-in-requirement";

const SIGN_IN_BLOCK_MESSAGES = new Set([
	"TWO_FACTOR_REQUIRED",
	"PASSKEY_REQUIRED",
]);

export const isSignInRequirementError = (error: unknown) =>
	SIGN_IN_BLOCK_MESSAGES.has(
		(error as { message?: string } | null)?.message ?? "",
	);
