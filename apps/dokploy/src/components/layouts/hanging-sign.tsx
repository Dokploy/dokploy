import type { LucideIcon } from "lucide-react";
import { motion, useAnimate, useReducedMotion } from "motion/react";
import { type ReactNode, useId } from "react";
import { ScrambleText } from "~/components/ui/scramble-text";
import { cn } from "~/lib/utils";

export const signActionClass =
	"group/action inline-flex flex-none items-center gap-1 rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

const Chain = ({ className }: { className?: string }) => {
	const id = useId();
	return (
		<svg
			aria-hidden
			className={cn("absolute inset-y-0 h-full w-2", className)}
			fill="none"
			stroke="currentColor"
			strokeWidth={1.25}
		>
			<pattern id={id} width={8} height={14} patternUnits="userSpaceOnUse">
				<rect x={1.75} y={1} width={4.5} height={8} rx={2.25} />
				<path d="M4 7.5 V14 M4 0 V2.5" strokeLinecap="round" />
			</pattern>
			<rect width="100%" height="100%" fill={`url(#${id})`} stroke="none" />
		</svg>
	);
};

interface Props {
	icon: LucideIcon;
	children: ReactNode;
}

/** A notice on two chains: the first hangs from the top of the window, the next ones from the sign above. */
export const HangingSign = ({ icon: Icon, children }: Props) => {
	const reducedMotion = useReducedMotion();
	const [scope, animate] = useAnimate<HTMLDivElement>();

	const nudge = () => {
		if (reducedMotion) return;
		animate(
			scope.current,
			{ rotate: [0, 0.7, -0.5, 0.25, 0] },
			{ duration: 1.4, ease: "easeInOut" },
		);
	};

	return (
		<motion.div
			data-banner
			initial={reducedMotion ? false : { y: -160, rotate: -2.5 }}
			animate={{ y: 0, rotate: 0 }}
			transition={{
				y: { type: "spring", stiffness: 170, damping: 17 },
				rotate: { type: "spring", stiffness: 60, damping: 4, delay: 0.1 },
			}}
			style={{ transformOrigin: "50% 0" }}
			className="group/sign mx-4 flex justify-center pt-3.5"
		>
			<div
				ref={scope}
				style={{ transformOrigin: "50% -14px" }}
				onPointerEnter={nudge}
				className="pointer-events-auto relative flex h-9 min-w-0 items-center gap-2 whitespace-nowrap rounded-lg border border-border bg-card px-4 text-[13px] text-muted-foreground shadow-md"
			>
				{/* The first chain also crosses the navbar (h-14), behind its buttons. */}
				<div className="pointer-events-none absolute bottom-full left-1/2 h-3.5 w-40 -translate-x-1/2 text-muted-foreground/60 group-first/sign:h-[70px] max-sm:w-28">
					<Chain className="left-0" />
					<Chain className="right-0" />
				</div>
				<Icon className="size-3.5 flex-none" />
				{children}
			</div>
		</motion.div>
	);
};

/** A page title on two chains, from the top of the window or of the card around the form on small screens. */
export const HangingTitle = ({ children }: { children: ReactNode }) => {
	const reducedMotion = useReducedMotion();
	const [scope, animate] = useAnimate<HTMLDivElement>();

	const nudge = () => {
		if (reducedMotion) return;
		animate(
			scope.current,
			{ rotate: [0, 0.7, -0.5, 0.25, 0] },
			{ duration: 1.8, ease: "easeInOut" },
		);
	};

	return (
		<motion.div
			initial={reducedMotion ? false : { rotate: -2 }}
			animate={{ rotate: 0 }}
			transition={{ type: "spring", stiffness: 40, damping: 3 }}
			className="mx-auto max-w-full origin-[50%_-28px] md:origin-[50%_-35svh]"
		>
			<div
				ref={scope}
				onPointerEnter={nudge}
				className="relative min-w-40 origin-[50%_-28px] rounded-lg border border-border bg-card px-6 py-2 text-center shadow-md md:origin-[50%_-35svh]"
			>
				{/* Heights are multiples of the 14px chain link, so a whole link meets the sign. */}
				<div className="pointer-events-none absolute inset-x-5 bottom-full h-7 text-muted-foreground/60 md:h-[1400px]">
					<Chain className="left-0" />
					<Chain className="right-0" />
				</div>
				<h1 className="font-title text-xl font-medium tracking-[-0.02em] text-balance break-words">
					{typeof children === "string" ? (
						<ScrambleText text={children} />
					) : (
						children
					)}
				</h1>
			</div>
		</motion.div>
	);
};
