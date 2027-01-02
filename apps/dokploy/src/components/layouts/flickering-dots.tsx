import { useEffect, useRef } from "react";
import { cn } from "~/lib/utils";

const DOT = 2;
const PITCH = 8;
const MAX_OPACITY = 0.55;
const TICK_MS = 100;
const CHANGED_PER_TICK = 0.03;

export const FlickeringDots = ({ className }: { className?: string }) => {
	const ref = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = ref.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) return;

		let columns = 0;
		let opacities = new Float32Array(0);
		let color = "";

		const drawDot = (index: number) => {
			const x = (index % columns) * PITCH;
			const y = Math.floor(index / columns) * PITCH;
			ctx.clearRect(x, y, DOT, DOT);
			ctx.globalAlpha = opacities[index] ?? 0;
			ctx.fillRect(x, y, DOT, DOT);
		};

		const drawAll = () => {
			color = getComputedStyle(canvas).color;
			ctx.fillStyle = color;
			for (let i = 0; i < opacities.length; i++) drawDot(i);
		};

		const resize = () => {
			const { clientWidth, clientHeight } = canvas;
			const ratio = window.devicePixelRatio || 1;
			canvas.width = clientWidth * ratio;
			canvas.height = clientHeight * ratio;
			ctx.scale(ratio, ratio);
			columns = Math.ceil(clientWidth / PITCH);
			opacities = Float32Array.from(
				{ length: columns * Math.ceil(clientHeight / PITCH) },
				() => Math.random() * MAX_OPACITY,
			);
			drawAll();
		};

		const tick = () => {
			if (document.hidden) return;
			// The canvas keeps its pixels when the theme changes, so repaint it.
			if (getComputedStyle(canvas).color !== color) drawAll();
			if (reducedMotion.matches) return;
			const count = Math.round(opacities.length * CHANGED_PER_TICK);
			for (let i = 0; i < count; i++) {
				const index = Math.floor(Math.random() * opacities.length);
				opacities[index] = Math.random() * MAX_OPACITY;
				drawDot(index);
			}
		};

		const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
		const observer = new ResizeObserver(resize);
		observer.observe(canvas);
		const timer = setInterval(tick, TICK_MS);

		return () => {
			observer.disconnect();
			clearInterval(timer);
		};
	}, []);

	return (
		<canvas
			ref={ref}
			aria-hidden
			className={cn("pointer-events-none text-foreground", className)}
		/>
	);
};
