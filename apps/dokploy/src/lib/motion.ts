import { useRouterState } from "@tanstack/react-router";
import { animate, type Transition } from "motion/react";
import { type RefObject, useLayoutEffect, useRef } from "react";

export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const PILL_SPRING: Transition = {
	type: "spring",
	stiffness: 480,
	damping: 40,
};

export const prefersReducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Some tabs are separate routes, so their whole page remounts. What was on screen a moment ago is kept here to slide from it.
const HANDOVER_MS = 1000;
const handovers = new Map<string, { value: unknown; at: number }>();

export const handOver = (key: string, value: unknown) =>
	handovers.set(key, { value, at: performance.now() });

export const takeOver = <T>(key: string): T | undefined => {
	const entry = handovers.get(key);
	return entry && performance.now() - entry.at < HANDOVER_MS
		? (entry.value as T)
		: undefined;
};

const findScroller = (element: HTMLElement) => {
	let node = element.parentElement;
	while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) {
		node = node.parentElement;
	}
	return node;
};

export const slideIn = (
	element: HTMLElement,
	axis: "x" | "y",
	direction: number,
) => {
	if (prefersReducedMotion()) return;
	const scroller = findScroller(element);
	const property = axis === "x" ? "overflowX" : "overflowY";
	const fits =
		!!scroller &&
		(axis === "x"
			? scroller.scrollWidth <= scroller.clientWidth
			: scroller.scrollHeight <= scroller.clientHeight);
	// The offset would make a page that fits scrollable, flashing a scrollbar.
	if (fits) scroller.style[property] = "hidden";
	animate(
		element,
		{ opacity: [0, 1], [axis]: [direction * (axis === "x" ? 28 : 14), 0] },
		{ duration: 0.32, ease: EASE_OUT },
	).then(() => {
		if (fits) scroller.style[property] = "";
	});
};

interface SlideOptions {
	/** What is shown; a change plays the animation. */
	id: string | undefined;
	/** Its place among its siblings, which decides the side it comes from. */
	index: number;
	axis?: "x" | "y";
	/** Set when changing tab remounts the component that calls this. */
	handoverKey?: string;
}

export const useSlideIn = <T extends HTMLElement>(
	ref: RefObject<T | null>,
	{ id, index, axis = "x", handoverKey }: SlideOptions,
) => {
	const shown = useRef<{ id: string | undefined; index: number } | null>(null);

	useLayoutEffect(() => {
		const previous =
			shown.current ??
			(handoverKey
				? takeOver<{ id: string | undefined; index: number }>(handoverKey)
				: undefined);
		shown.current = { id, index };
		if (!ref.current || !previous?.id || !id || previous.id === id) return;
		slideIn(ref.current, axis, index < previous.index ? -1 : 1);
	}, [id, index, axis, handoverKey, ref]);

	useLayoutEffect(
		() => () => {
			if (handoverKey) handOver(handoverKey, shown.current);
		},
		[handoverKey],
	);
};

/** The path of the page on screen. useLocation is already ahead of it while the next page loads. */
export const useRenderedPathname = () =>
	useRouterState({ select: (state) => state.matches.at(-1)?.pathname ?? "" });
