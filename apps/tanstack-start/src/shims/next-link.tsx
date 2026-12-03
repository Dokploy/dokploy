import { useLocation, useRouter } from "@tanstack/react-router";
import * as React from "react";
import { buildHref, type NextUrl, navigate } from "./next-router";

type NextLinkProps = Omit<React.ComponentPropsWithoutRef<"a">, "href"> & {
	href: NextUrl;
	as?: NextUrl;
	replace?: boolean;
	prefetch?: boolean | null;
	shallow?: boolean;
	scroll?: boolean;
	passHref?: boolean;
	legacyBehavior?: boolean;
	locale?: string | false;
};

const isModifiedEvent = (event: React.MouseEvent<HTMLAnchorElement>) =>
	event.metaKey ||
	event.ctrlKey ||
	event.shiftKey ||
	event.altKey ||
	event.button !== 0 ||
	(event.currentTarget.target && event.currentTarget.target !== "_self");

/** next/link: a plain <a> whose same-origin clicks become client-side navigations. */
const Link = React.forwardRef<HTMLAnchorElement, NextLinkProps>(
	(
		{
			href,
			as,
			replace,
			shallow,
			scroll,
			prefetch: _prefetch,
			passHref: _passHref,
			legacyBehavior: _legacyBehavior,
			locale: _locale,
			onClick,
			...props
		},
		ref,
	) => {
		const router = useRouter();
		const location = useLocation();
		const target = as ?? href;
		const hrefString = buildHref(target, location.pathname);

		const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
			onClick?.(event);
			if (event.defaultPrevented || isModifiedEvent(event)) return;
			if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(hrefString)) return;
			event.preventDefault();
			void navigate(router, target, location.pathname, replace === true, {
				shallow,
				scroll,
			});
		};

		return <a ref={ref} href={hrefString} onClick={handleClick} {...props} />;
	},
);

Link.displayName = "Link";

export default Link;
