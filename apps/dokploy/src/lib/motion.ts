export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const prefersReducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;
