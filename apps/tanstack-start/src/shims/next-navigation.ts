import { useRouter as useTanstackRouter } from "@tanstack/react-router";
import { useMemo } from "react";
import { navigate, useRenderedLocation } from "./next-router";

export const usePathname = () => useRenderedLocation().pathname;

export const useSearchParams = () => {
	const searchStr = useRenderedLocation().searchStr;
	return useMemo(() => new URLSearchParams(searchStr), [searchStr]);
};

export const useRouter = () => {
	const router = useTanstackRouter();
	const pathname = useRenderedLocation().pathname;
	return useMemo(
		() => ({
			push: (href: string, options?: { scroll?: boolean }) => {
				void navigate(router, href, pathname, false, options);
			},
			replace: (href: string, options?: { scroll?: boolean }) => {
				void navigate(router, href, pathname, true, options);
			},
			back: () => router.history.back(),
			forward: () => router.history.forward(),
			refresh: () => {
				void router.invalidate();
			},
			prefetch: (_href: string) => {},
		}),
		[router, pathname],
	);
};
