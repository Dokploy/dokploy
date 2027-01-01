import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Header } from "~/components/layouts/header";
import { SidebarContent } from "~/components/layouts/sidebar";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { SIDEBAR_STORAGE_KEY } from "~/lib/sidebar";
import { cn } from "~/lib/utils";

interface Props {
	banner?: ReactNode;
	children: ReactNode;
}

export const AppShell = ({ banner, children }: Props) => {
	const [collapsed, setCollapsed] = useState(
		() => localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true",
	);
	const [menuOpen, setMenuOpen] = useState(false);

	const toggle = () => {
		localStorage.setItem(SIDEBAR_STORAGE_KEY, String(!collapsed));
		setCollapsed(!collapsed);
	};

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key.toLowerCase() !== "b" || !(e.metaKey || e.ctrlKey)) return;
			// Ctrl+B belongs to the shell (tmux prefix) and to text editors.
			if (
				(e.target as HTMLElement).closest(
					"input, textarea, [contenteditable=true]",
				)
			) {
				return;
			}
			e.preventDefault();
			toggle();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	});

	return (
		<div
			data-app-shell
			style={
				{ "--sidebar-width": collapsed ? "4rem" : "16rem" } as CSSProperties
			}
			className="flex h-dvh flex-col overflow-hidden bg-sidebar text-foreground"
		>
			<Header collapsed={collapsed} onOpenMenu={() => setMenuOpen(true)} />
			<div className="flex min-h-0 flex-1">
				<aside
					aria-label="Sidebar"
					className="flex w-(--sidebar-width) flex-none flex-col overflow-hidden transition-[width] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none max-md:hidden"
				>
					<SidebarContent collapsed={collapsed} onToggle={toggle} />
				</aside>
				<div className="relative flex min-w-0 flex-1 flex-col border-t border-border bg-background md:rounded-tl-xl md:border-l">
					{/* Mostly over the sidebar's empty margin, so it doesn't cover the page. Skipped by Tab, as the sidebar has its own button. */}
					<button
						type="button"
						tabIndex={-1}
						aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
						title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
						onClick={toggle}
						className={cn(
							"absolute inset-y-0 -left-3 z-10 w-4 after:absolute after:inset-y-3 after:right-[3px] after:w-0.5 after:rounded-full after:transition-colors hover:after:bg-muted-foreground/50 max-md:hidden",
							collapsed ? "cursor-e-resize" : "cursor-w-resize",
						)}
					/>
					<div className="pointer-events-none absolute inset-x-0 top-0 z-20">
						{banner}
					</div>
					<main
						data-scroll-restoration-id="app-main"
						className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto md:rounded-tl-xl"
					>
						{children}
					</main>
				</div>
			</div>
			<Sheet open={menuOpen} onOpenChange={setMenuOpen}>
				<SheetContent
					side="left"
					aria-describedby={undefined}
					showCloseButton={false}
					className="gap-0 bg-sidebar"
				>
					<SheetTitle className="sr-only">Menu</SheetTitle>
					<SidebarContent
						onNavigate={() => setMenuOpen(false)}
						onClose={() => setMenuOpen(false)}
					/>
				</SheetContent>
			</Sheet>
		</div>
	);
};
