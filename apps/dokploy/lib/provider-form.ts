export interface ProviderWithGitMeta {
	gitProvider?: {
		createdAt?: string | null;
	} | null;
}

export const UNSAVED_CHANGES_MESSAGE =
	"You have unsaved provider changes. Are you sure you want to leave and discard them?";

/**
 * Picks the single configured provider account, or the most recently created
 * one when multiple accounts exist.
 */
export const pickDefaultProviderId = <T extends ProviderWithGitMeta>(
	providers: readonly T[] | undefined,
	getId: (provider: T) => string,
): string | undefined => {
	if (!providers || providers.length === 0) {
		return undefined;
	}

	if (providers.length === 1) {
		const single = providers[0];
		return single ? getId(single) : undefined;
	}

	let latest = providers[0];
	let latestTimestamp = Number.NEGATIVE_INFINITY;

	for (const provider of providers) {
		const rawDate = provider.gitProvider?.createdAt;
		const parsed = rawDate ? Date.parse(rawDate) : Number.NaN;
		if (!Number.isNaN(parsed) && parsed > latestTimestamp) {
			latestTimestamp = parsed;
			latest = provider;
		}
	}

	return latest ? getId(latest) : undefined;
};

/**
 * Picks the branch to preselect for a repository: the sole branch when only
 * one exists, or the repository's default branch when present in `branches`.
 */
export const pickDefaultBranch = (
	branches: readonly { name: string }[] | undefined,
	preferredDefaultBranch?: string | null,
): string | undefined => {
	if (!branches || branches.length === 0) {
		return undefined;
	}

	if (branches.length === 1) {
		return branches[0]?.name;
	}

	if (
		preferredDefaultBranch &&
		branches.some((branch) => branch.name === preferredDefaultBranch)
	) {
		return preferredDefaultBranch;
	}

	return undefined;
};
