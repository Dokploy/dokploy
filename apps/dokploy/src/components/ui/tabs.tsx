import { cva, type VariantProps } from "class-variance-authority";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "~/lib/utils";

function Tabs({
	className,
	orientation = "horizontal",
	...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
	return (
		<TabsPrimitive.Root
			data-slot="tabs"
			data-orientation={orientation}
			className={cn(
				"group/tabs flex gap-2 data-horizontal:flex-col",
				className,
			)}
			{...props}
		/>
	);
}

const tabsListVariants = cva(
	"group/tabs-list inline-flex w-fit items-center justify-center-safe rounded-lg p-1 text-muted-foreground group-data-horizontal/tabs:h-10 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
	{
		variants: {
			variant: {
				default: "bg-muted max-w-full overflow-x-auto overflow-y-hidden",
				line: "gap-1 bg-transparent",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

function TabsList({
	className,
	variant = "default",
	ref,
	...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
	VariantProps<typeof tabsListVariants>) {
	const listRef = React.useRef<HTMLDivElement | null>(null);
	const leftBtnRef = React.useRef<HTMLButtonElement | null>(null);
	const rightBtnRef = React.useRef<HTMLButtonElement | null>(null);
	const [canScrollLeft, setCanScrollLeft] = React.useState(false);
	const [canScrollRight, setCanScrollRight] = React.useState(false);
	const isDefaultVariant = (variant ?? "default") === "default";

	const setRefs = React.useCallback(
		(node: HTMLDivElement | null) => {
			listRef.current = node;
			if (typeof ref === "function") {
				ref(node);
			} else if (ref && typeof ref === "object") {
				(ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
			}
		},
		[ref],
	);

	const updateScrollState = React.useCallback(() => {
		const el = listRef.current;
		if (!el || !isDefaultVariant || el.dataset.orientation === "vertical") {
			setCanScrollLeft(false);
			setCanScrollRight(false);
			return;
		}
		const { scrollLeft, scrollWidth, clientWidth } = el;
		const nextCanLeft = scrollLeft > 1;
		const nextCanRight = scrollLeft + clientWidth < scrollWidth - 1;

		const moveFocusFrom = (
			hidingBtn: HTMLButtonElement | null,
			oppositeBtn: HTMLButtonElement | null,
		) => {
			if (!hidingBtn || document.activeElement !== hidingBtn) return;
			const target =
				oppositeBtn ??
				el.querySelector<HTMLElement>(
					'[role="tab"][data-active], [role="tab"][aria-selected="true"]',
				) ??
				el.querySelector<HTMLElement>('[role="tab"]');
			target?.focus({ preventScroll: true });
		};

		if (!nextCanLeft) {
			moveFocusFrom(
				leftBtnRef.current,
				nextCanRight ? rightBtnRef.current : null,
			);
		}
		if (!nextCanRight) {
			moveFocusFrom(
				rightBtnRef.current,
				nextCanLeft ? leftBtnRef.current : null,
			);
		}

		setCanScrollLeft(nextCanLeft);
		setCanScrollRight(nextCanRight);
	}, [isDefaultVariant]);

	React.useEffect(() => {
		const el = listRef.current;
		if (!el || !isDefaultVariant) return;

		updateScrollState();

		el.addEventListener("scroll", updateScrollState, { passive: true });
		const resizeObserver = new ResizeObserver(updateScrollState);
		resizeObserver.observe(el);
		const mutationObserver = new MutationObserver(updateScrollState);
		mutationObserver.observe(el, { childList: true, subtree: true });

		return () => {
			el.removeEventListener("scroll", updateScrollState);
			resizeObserver.disconnect();
			mutationObserver.disconnect();
		};
	}, [isDefaultVariant, updateScrollState]);

	const scrollByDirection = (direction: "left" | "right") => {
		const el = listRef.current;
		if (!el) return;
		const offset = Math.max(el.clientWidth * 0.6, 150);
		el.scrollBy({
			left: direction === "left" ? -offset : offset,
			behavior: "smooth",
		});
	};

	return (
		<div
			className={cn(
				"relative inline-flex max-w-full items-center",
				className?.includes("w-full") && "w-full",
				className?.includes("shrink-0") && "shrink-0",
				className?.includes("self-start") && "self-start",
			)}
		>
			{isDefaultVariant && canScrollLeft && (
				<div className="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center rounded-l-lg bg-linear-to-r from-muted via-muted/90 to-transparent pl-1 pr-3">
					<button
						ref={leftBtnRef}
						type="button"
						aria-label="Scroll tabs left"
						onClick={() => scrollByDirection("left")}
						className="pointer-events-auto inline-flex size-7 items-center justify-center rounded-md bg-background/80 text-muted-foreground shadow-sm ring-1 ring-border/50 transition-colors hover:bg-background hover:text-foreground"
					>
						<ChevronLeftIcon className="size-4" />
					</button>
				</div>
			)}
			<TabsPrimitive.List
				ref={setRefs}
				data-slot="tabs-list"
				data-variant={variant}
				className={cn(tabsListVariants({ variant }), className)}
				{...props}
			/>
			{isDefaultVariant && canScrollRight && (
				<div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center rounded-r-lg bg-linear-to-l from-muted via-muted/90 to-transparent pr-1 pl-3">
					<button
						ref={rightBtnRef}
						type="button"
						aria-label="Scroll tabs right"
						onClick={() => scrollByDirection("right")}
						className="pointer-events-auto inline-flex size-7 items-center justify-center rounded-md bg-background/80 text-muted-foreground shadow-sm ring-1 ring-border/50 transition-colors hover:bg-background hover:text-foreground"
					>
						<ChevronRightIcon className="size-4" />
					</button>
				</div>
			)}
		</div>
	);
}

function TabsTrigger({
	className,
	...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
	return (
		<TabsPrimitive.Trigger
			data-slot="tabs-trigger"
			className={cn(
				"relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 dark:text-muted-foreground dark:hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
				"group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
				"data-active:bg-background data-active:text-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground",
				"after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
				className,
			)}
			{...props}
		/>
	);
}

function TabsContent({
	className,
	...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
	return (
		<TabsPrimitive.Content
			data-slot="tabs-content"
			className={cn("mt-2 flex-1 text-sm outline-none", className)}
			{...props}
		/>
	);
}

export { Tabs, TabsContent, TabsList, TabsTrigger, tabsListVariants };
