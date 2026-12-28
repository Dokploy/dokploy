import { animate } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import {
	handOver,
	PILL_SPRING,
	prefersReducedMotion,
	takeOver,
} from "~/lib/motion";
import { cn } from "~/lib/utils";

const ACTIVE =
	'[aria-current="page"], [aria-selected="true"], [aria-pressed="true"], [data-pill="true"]';
const SETTLE_MS = 400;

type Box = { x: number; y: number; width: number; height: number };

const boxWithin = (element: HTMLElement, container: HTMLElement): Box => {
	let x = 0;
	let y = 0;
	let node: HTMLElement | null = element;
	while (node && node !== container) {
		x += node.offsetLeft;
		y += node.offsetTop;
		node = node.offsetParent as HTMLElement | null;
	}
	return { x, y, width: element.offsetWidth, height: element.offsetHeight };
};

interface Props {
	className?: string;
	/** Set when changing tab remounts the bar, so the highlight still slides. */
	handoverKey?: string;
}

/**
 * Highlight that slides to the active item of its parent, which has to be `relative isolate`.
 * It measures offsets instead of using layoutId, which drifts inside scrolling and scaled containers.
 */
export const SlidingPill = ({ className, handoverKey }: Props) => {
	const ref = useRef<HTMLSpanElement>(null);
	// In a ref because StrictMode's extra cleanup overwrites the handover with the new position.
	const start = useRef<Box | null>(null);

	useLayoutEffect(() => {
		const pill = ref.current;
		const container = pill?.parentElement;
		if (!pill || !container) return;

		let current: HTMLElement | null = null;
		let changedAt = Number.NEGATIVE_INFINITY;
		if (handoverKey) start.current ??= takeOver<Box>(handoverKey) ?? null;
		let box = start.current ?? undefined;
		let startsFrom = box;

		const update = () => {
			const active = container.querySelector<HTMLElement>(ACTIVE);
			if (!active) {
				current = null;
				box = undefined;
				animate(pill, { opacity: 0 }, { duration: 0.15 });
				return;
			}
			if (active !== current) {
				if (box) changedAt = performance.now();
				current = active;
			}
			const next = boxWithin(active, container);
			const unchanged =
				box &&
				next.x === box.x &&
				next.y === box.y &&
				next.width === box.width &&
				next.height === box.height;
			if (unchanged) return;
			box = next;
			if (container.scrollWidth > container.clientWidth) {
				container.scrollLeft =
					next.x - (container.clientWidth - next.width) / 2;
			}
			const from = startsFrom;
			startsFrom = undefined;
			// Outside a tab change the item itself moved (a group opening, a resize), so stick to it.
			const slides =
				performance.now() - changedAt < SETTLE_MS && !prefersReducedMotion();
			if (slides && from) {
				animate(
					pill,
					{
						x: [from.x, next.x],
						y: [from.y, next.y],
						width: [from.width, next.width],
						height: [from.height, next.height],
						opacity: [1, 1],
					},
					PILL_SPRING,
				);
				return;
			}
			animate(
				pill,
				{ ...next, opacity: 1 },
				slides ? PILL_SPRING : { duration: 0 },
			);
		};

		const resizes = new ResizeObserver(update);
		const observeItems = () => {
			resizes.disconnect();
			resizes.observe(container);
			for (const item of container.children) {
				if (item !== pill) resizes.observe(item);
			}
		};
		const mutations = new MutationObserver((records) => {
			if (records.some((record) => record.type === "childList")) observeItems();
			update();
		});
		update();
		observeItems();
		mutations.observe(container, {
			subtree: true,
			childList: true,
			attributeFilter: [
				"aria-current",
				"aria-selected",
				"aria-pressed",
				"data-pill",
			],
		});
		return () => {
			mutations.disconnect();
			resizes.disconnect();
			if (handoverKey && box) handOver(handoverKey, box);
		};
	}, [handoverKey]);

	return (
		<span
			ref={ref}
			aria-hidden
			className={cn(
				"pointer-events-none absolute top-0 left-0 -z-10 opacity-0",
				className,
			)}
		/>
	);
};
