import { useLayoutEffect, useRef, useState } from "react";

/**
 * Animates an element's height from its old content to the new whenever `key`
 * changes, e.g. when a dialog swaps one form for another. Returns the ref to
 * attach. The height stays automatic the rest of the time, so content that
 * resizes on its own (collapsibles, textareas) is left alone.
 */
export const useAnimateHeight = <T extends HTMLElement>(key?: string) => {
	const [el, setEl] = useState<T | null>(null);
	const lastHeight = useRef<number | null>(null);

	useLayoutEffect(() => {
		lastHeight.current = null;
		if (!el || key === undefined) return;
		// Runs after layout effects, so during the effect below this still holds the height of the content that was just replaced.
		const observer = new ResizeObserver(() => {
			lastHeight.current = el.offsetHeight;
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, [el, key === undefined]);

	// `key` is the trigger here, not an input.
	useLayoutEffect(() => {
		const from = lastHeight.current;
		if (
			!el ||
			from === null ||
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			return;
		}
		let animation: Animation | undefined;
		let frame = 0;
		let settled = -1;
		const hold = () => {
			el.style.height = `${from}px`;
			el.style.overflow = "hidden";
		};
		const release = () => {
			el.style.height = "";
			el.style.overflow = "";
		};
		// New content often lands a frame or two after the switch (tab panels, forms that mount their fields late), so hold the old height until two frames agree on the new one.
		const measure = () => {
			el.style.height = "";
			const to = el.offsetHeight;
			if (to !== settled && frame < 8) {
				settled = to;
				frame += 1;
				hold();
				request = requestAnimationFrame(measure);
				return;
			}
			release();
			if (to === from) return;
			animation = el.animate(
				[
					{ height: `${from}px`, overflow: "hidden" },
					{ height: `${to}px`, overflow: "hidden" },
				],
				{ duration: 220, easing: "cubic-bezier(0.25, 1, 0.5, 1)" },
			);
		};
		hold();
		let request = requestAnimationFrame(measure);
		return () => {
			cancelAnimationFrame(request);
			release();
			animation?.cancel();
		};
	}, [key]);

	return setEl;
};
