import { type RefObject, useLayoutEffect, useRef } from "react";
import { SETTINGS_SECTION_META } from "~/components/dashboard/settings/section-meta";
import { slideIn, useRenderedPathname } from "~/lib/motion";

const PAGES = ["home", "projects", "project", "services", "infrastructure"];

/** Pages in sidebar order. Tabs of one page share an id: they slide their own content. */
const pageOf = (pathname: string) => {
	const [root = "", section = ""] = pathname.split("/").filter(Boolean);
	if (root === "settings") {
		const isOrganization = section === "users" || section === "tags";
		return {
			id: `settings/${isOrganization ? "organization" : section}`,
			index:
				PAGES.length +
				SETTINGS_SECTION_META.findIndex((item) => item.key === section),
		};
	}
	if (root === "profile") return { id: `profile/${section}`, index: 100 };
	return {
		id: root === "project" ? `project/${section}` : root,
		index: PAGES.indexOf(root),
	};
};

/** Slides a page in from the side of the sidebar it sits on, relative to the page before it. */
export const usePageSlide = (mainRef: RefObject<HTMLElement | null>) => {
	const { id, index } = pageOf(useRenderedPathname());
	const shown = useRef<{ id: string; index: number } | null>(null);

	useLayoutEffect(() => {
		const previous = shown.current;
		shown.current = { id, index };
		const page = mainRef.current?.firstElementChild;
		if (!previous || previous.id === id || !(page instanceof HTMLElement)) {
			return;
		}
		slideIn(page, "y", index < previous.index ? -1 : 1);
	}, [id, index, mainRef]);
};
