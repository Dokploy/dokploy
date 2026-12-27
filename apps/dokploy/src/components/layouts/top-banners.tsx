import { type ReactNode, useLayoutEffect, useRef } from "react";

export const TopBanners = ({ children }: { children: ReactNode }) => {
	const ref = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const { style } = document.documentElement;
		const measure = () =>
			style.setProperty(
				"--banner-height",
				`${element.getBoundingClientRect().height}px`,
			);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => {
			observer.disconnect();
			style.removeProperty("--banner-height");
		};
	}, []);

	return <div ref={ref}>{children}</div>;
};
