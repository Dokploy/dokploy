import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";
import { Button } from "~/components/ui/button";
import {
	CloseOwnerMenuContext,
	wasNestedPopupClosedByPress,
	wasNestedPopupJustClosed,
} from "~/components/ui/nested-popup-context";
import { cn } from "~/lib/utils";

function useCloseOwnerMenu(open: boolean | undefined) {
	const closeOwnerMenu = React.useContext(CloseOwnerMenuContext);
	const wasOpen = React.useRef(open);
	React.useEffect(() => {
		if (wasOpen.current && open === false) closeOwnerMenu?.();
		wasOpen.current = open;
	}, [open, closeOwnerMenu]);
	return (next: boolean) => {
		if (!next && open === undefined) closeOwnerMenu?.();
	};
}

function Dialog({
	open,
	onOpenChange,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
	const onClose = useCloseOwnerMenu(open);
	return (
		<CloseOwnerMenuContext.Provider value={null}>
			<DialogPrimitive.Root
				data-slot="dialog"
				open={open}
				onOpenChange={(next) => {
					onOpenChange?.(next);
					onClose(next);
				}}
				{...props}
			/>
		</CloseOwnerMenuContext.Provider>
	);
}

function DialogTrigger({
	...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
	return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
	...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
	return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({
	...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
	return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
	return (
		<DialogPrimitive.Overlay
			data-slot="dialog-overlay"
			className={cn(
				"fixed inset-0 isolate z-50 bg-black/10 duration-200 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
				className,
			)}
			{...props}
		/>
	);
}

// Radix focuses the first control and selects all its text, so one key press would replace a saved name. On touch screens it also opens the keyboard.
function wouldSelectField(content: HTMLElement) {
	const first = content.querySelector(
		"input:not([type=hidden], :disabled), textarea:not(:disabled), button:not(:disabled), a[href]",
	);
	if (
		!(first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement)
	) {
		return false;
	}
	return first.value !== "" || window.matchMedia("(pointer: coarse)").matches;
}

/** For `onOpenAutoFocus`: keeps the first action button from looking selected. */
function focusPopup(event: Event) {
	event.preventDefault();
	(event.currentTarget as HTMLElement).focus();
}

function DialogContent({
	className,
	children,
	showCloseButton = true,
	onOpenAutoFocus,
	onPointerDownOutside,
	onEscapeKeyDown,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
	showCloseButton?: boolean;
}) {
	return (
		<DialogPortal>
			<DialogOverlay />
			<DialogPrimitive.Content
				data-slot="dialog-content"
				className={cn(
					"fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto overscroll-contain rounded-xl bg-popover p-6 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none sm:max-w-lg data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
					className,
				)}
				onOpenAutoFocus={(event) => {
					onOpenAutoFocus?.(event);
					if (event.defaultPrevented) return;
					if (wouldSelectField(event.currentTarget as HTMLElement)) {
						focusPopup(event);
					}
				}}
				onPointerDownOutside={(event) => {
					if (
						wasNestedPopupJustClosed() ||
						wasNestedPopupClosedByPress(event.detail.originalEvent)
					) {
						event.preventDefault();
						return;
					}
					onPointerDownOutside?.(event);
				}}
				onEscapeKeyDown={(event) => {
					if (wasNestedPopupJustClosed()) {
						event.preventDefault();
						return;
					}
					onEscapeKeyDown?.(event);
				}}
				{...props}
			>
				{children}
				{showCloseButton && (
					<DialogPrimitive.Close data-slot="dialog-close" asChild>
						<Button
							variant="outline"
							className="absolute top-4 right-6 size-8"
							size="icon"
						>
							<XIcon />
							<span className="sr-only">Close</span>
						</Button>
					</DialogPrimitive.Close>
				)}
			</DialogPrimitive.Content>
		</DialogPortal>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="dialog-header"
			className={cn(
				"flex flex-col gap-2 *:data-[slot=dialog-title]:pr-10",
				className,
			)}
			{...props}
		/>
	);
}

function DialogFooter({
	className,
	showCloseButton = false,
	children,
	...props
}: React.ComponentProps<"div"> & {
	showCloseButton?: boolean;
}) {
	return (
		<div
			data-slot="dialog-footer"
			className={cn(
				"flex flex-wrap gap-2 max-sm:*:flex-1 sm:justify-end max-sm:[&>div]:min-w-full max-sm:[&>div]:flex-row max-sm:[&>div:empty]:hidden max-sm:[&>div>button:not([role=checkbox])]:flex-1",
				className,
			)}
			{...props}
		>
			{children}
			{showCloseButton && (
				<DialogPrimitive.Close asChild>
					<Button variant="outline">Close</Button>
				</DialogPrimitive.Close>
			)}
		</div>
	);
}

function DialogTitle({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
	return (
		<DialogPrimitive.Title
			data-slot="dialog-title"
			className={cn("text-base leading-none font-medium", className)}
			{...props}
		/>
	);
}

function DialogDescription({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
	return (
		<DialogPrimitive.Description
			data-slot="dialog-description"
			className={cn(
				"text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
				className,
			)}
			{...props}
		/>
	);
}

export {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogOverlay,
	DialogPortal,
	DialogTitle,
	DialogTrigger,
	focusPopup,
	useCloseOwnerMenu,
};
