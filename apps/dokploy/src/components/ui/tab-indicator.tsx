import { useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";

const ACTIVE =
	'[aria-selected="true"], [aria-current="page"], [aria-pressed="true"]';

// Where a bar last sat, for tab bars whose tabs are separate routes and so remount on every switch.
const lastPlace = new Map<string, { style: string; at: number }>();
const HANDOVER_MS = 500;

const VARIANTS = {
	line: "bottom-0 h-px bg-foreground",
	pill: "top-0 -z-10 rounded-md bg-foreground/10",
	segment:
		"top-0 -z-10 rounded-md bg-foreground/10 ring-1 ring-muted-foreground/30",
	// Mirrors the active TabsTrigger of the default TabsList.
	tab: "top-0 -z-10 rounded-md border border-transparent bg-background shadow-sm dark:border-input dark:bg-input/30",
};

/**
 * Marker that slides to the active item of its parent tab bar or segmented
 * control: an underline, or a background behind the item for the other
 * variants. The parent must be `relative` (and `isolate` for the background
 * variants, which sit behind the items). Items keep their own static active
 * style until this has measured: the parent then gets `data-tab-indicator`
 * and a rule in styles.css hides the item's copy.
 */
function TabIndicator({
	variant = "line",
	persistKey,
	className,
}: {
	variant?: keyof typeof VARIANTS;
	/** Lets the marker slide across a remount of the tab bar. */
	persistKey?: string;
	className?: string;
}) {
	const ref = useRef<HTMLSpanElement>(null);

	useLayoutEffect(() => {
		const bar = ref.current;
		const list = bar?.parentElement;
		if (!bar || !list) return;

		let visible = false;
		let observed: HTMLElement | null = null;
		const resize = new ResizeObserver(() => update());

		const update = () => {
			const active = list.querySelector<HTMLElement>(ACTIVE);
			if (active !== observed) {
				if (observed) resize.unobserve(observed);
				if (active) resize.observe(active);
				observed = active;
			}
			if (!active || active.offsetWidth === 0) {
				visible = false;
				bar.style.opacity = "0";
				return;
			}
			// Appearing from nowhere should not slide in from the last position.
			if (!visible) {
				bar.style.transitionProperty = "none";
				const last = persistKey ? lastPlace.get(persistKey) : undefined;
				if (last && Date.now() - last.at < HANDOVER_MS) {
					bar.style.cssText = `${last.style};transition-property:none`;
					bar.getBoundingClientRect();
					bar.style.transitionProperty = "";
					visible = true;
				}
			}
			bar.style.width = `${active.offsetWidth}px`;
			if (variant !== "line") {
				bar.style.height = `${active.offsetHeight}px`;
				bar.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
			} else {
				bar.style.transform = `translateX(${active.offsetLeft}px)`;
			}
			bar.style.opacity = "1";
			if (!visible) {
				bar.getBoundingClientRect();
				bar.style.transitionProperty = "";
				visible = true;
			}
			list.setAttribute(
				"data-tab-indicator",
				variant === "line" ? "line" : "fill",
			);
		};

		const mutation = new MutationObserver(update);
		mutation.observe(list, {
			subtree: true,
			childList: true,
			characterData: true,
			attributeFilter: ["aria-selected", "aria-current", "aria-pressed"],
		});
		resize.observe(list);
		update();

		return () => {
			mutation.disconnect();
			resize.disconnect();
			if (persistKey && visible) {
				// The computed values, not the inline targets: a remount can interrupt a slide that is still running.
				const now = getComputedStyle(bar);
				lastPlace.set(persistKey, {
					style: `width:${now.width};height:${now.height};transform:${now.transform};opacity:1`,
					at: Date.now(),
				});
			}
			list.removeAttribute("data-tab-indicator");
		};
	}, [variant, persistKey]);

	return (
		<span
			ref={ref}
			aria-hidden
			className={cn(
				"pointer-events-none absolute left-0 opacity-0 transition-[transform,width] duration-250 ease-[cubic-bezier(0.25,1,0.5,1)] motion-reduce:transition-none",
				VARIANTS[variant],
				className,
			)}
		/>
	);
}

export { TabIndicator };
