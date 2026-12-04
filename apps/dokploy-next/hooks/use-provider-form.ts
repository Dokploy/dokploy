import { useRouter } from "next/router";
import { useEffect } from "react";
import {
	type ProviderWithGitMeta,
	pickDefaultBranch,
	pickDefaultProviderId,
	UNSAVED_CHANGES_MESSAGE,
} from "@/lib/provider-form";

interface UseProviderAutoSelectOptions<TProvider extends ProviderWithGitMeta> {
	isReady: boolean;
	resetKey?: string;
	providers: readonly TProvider[] | undefined;
	getProviderId: (provider: TProvider) => string;
	getCurrentProviderId: () => string;
	onSelectProvider: (providerId: string) => void;
	branches: readonly { name: string }[] | undefined;
	isFetchingBranches: boolean;
	repositoryKey: string;
	getCurrentBranch: () => string;
	defaultBranch?: string | null;
	onSelectBranch: (branchName: string) => void;
}

export const useProviderAutoSelect = <TProvider extends ProviderWithGitMeta>({
	isReady,
	resetKey,
	providers,
	getProviderId,
	getCurrentProviderId,
	onSelectProvider,
	branches,
	isFetchingBranches,
	repositoryKey,
	getCurrentBranch,
	defaultBranch,
	onSelectBranch,
}: UseProviderAutoSelectOptions<TProvider>) => {
	useEffect(() => {
		if (!isReady || !providers?.length || getCurrentProviderId()) {
			return;
		}

		const nextProviderId = pickDefaultProviderId(providers, getProviderId);
		if (nextProviderId) {
			onSelectProvider(nextProviderId);
		}
	}, [isReady, resetKey, providers]);

	useEffect(() => {
		if (
			!isReady ||
			!repositoryKey ||
			isFetchingBranches ||
			!branches?.length ||
			getCurrentBranch()
		) {
			return;
		}

		const nextBranch = pickDefaultBranch(branches, defaultBranch);
		if (nextBranch) {
			onSelectBranch(nextBranch);
		}
	}, [isReady, repositoryKey, isFetchingBranches, branches, defaultBranch]);
};

interface UseUnsavedChangesWarningOptions {
	isDirty: boolean;
	onDirtyChange?: (isDirty: boolean) => void;
}

export const useUnsavedChangesWarning = ({
	isDirty,
	onDirtyChange,
}: UseUnsavedChangesWarningOptions) => {
	const router = useRouter();

	useEffect(() => {
		onDirtyChange?.(isDirty);
		return () => {
			onDirtyChange?.(false);
		};
	}, [isDirty, onDirtyChange]);

	useEffect(() => {
		if (!isDirty) {
			return;
		}

		const handleBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};

		const handleRouteChangeStart = (url: string) => {
			if (url === router.asPath) {
				return;
			}
			if (!window.confirm(UNSAVED_CHANGES_MESSAGE)) {
				router.events?.emit("routeChangeError");
				throw "Route change aborted by user";
			}
		};

		window.addEventListener("beforeunload", handleBeforeUnload);
		router?.events?.on("routeChangeStart", handleRouteChangeStart);

		return () => {
			window.removeEventListener("beforeunload", handleBeforeUnload);
			router?.events?.off("routeChangeStart", handleRouteChangeStart);
		};
	}, [isDirty, router]);
};
