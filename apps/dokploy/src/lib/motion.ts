import { useRouterState } from "@tanstack/react-router";
import type { Transition } from "motion/react";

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

/** The path of the page on screen. useLocation is already ahead of it while the next page loads. */
export const useRenderedPathname = () =>
	useRouterState({ select: (state) => state.matches.at(-1)?.pathname ?? "" });
