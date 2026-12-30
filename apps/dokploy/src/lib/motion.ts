export const prefersReducedMotion = () =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const easeOut = (t: number) => 1 - (1 - t) ** 5;

/** Calls onProgress on every frame until it reaches 1. Returns a function that stops it. */
export const animate = (
	durationMs: number,
	onProgress: (progress: number) => void,
) => {
	const start = performance.now();
	const step = (now: number) => {
		// The first frame's timestamp can be earlier than start.
		const t = Math.min(1, Math.max(0, (now - start) / durationMs));
		if (t < 1) frame = requestAnimationFrame(step);
		onProgress(easeOut(t));
	};
	let frame = requestAnimationFrame(step);
	return () => cancelAnimationFrame(frame);
};
