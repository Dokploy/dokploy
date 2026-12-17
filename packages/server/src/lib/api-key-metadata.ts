// A key without an organization is rejected by validateRequest, so it can never be used.
export const getApiKeyOrganizationId = (
	metadata: string | null | undefined,
): string | undefined => {
	if (!metadata) return undefined;
	try {
		const parsed = JSON.parse(metadata) as { organizationId?: unknown } | null;
		const organizationId = parsed?.organizationId;
		return typeof organizationId === "string" && organizationId
			? organizationId
			: undefined;
	} catch {
		return undefined;
	}
};
