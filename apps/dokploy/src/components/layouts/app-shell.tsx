import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { Header } from "~/components/layouts/header";
import { SidebarContent } from "~/components/layouts/sidebar";
import { usePageSlide } from "~/components/layouts/use-page-slide";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";

const STORAGE_KEY = "sidebar-collapsed";

interface Props {
	banner?: ReactNode;
	children: ReactNode;
}

export const AppShell = ({ banner, children }: Props) => {
	const [collapsed, setCollapsed] = useState(
		() => localStorage.getItem(STORAGE_KEY) === "true",
	);
	const [menuOpen, setMenuOpen] = useState(false);

	const mainRef = useRef<HTMLElement>(null);
	usePageSlide(mainRef);

	const toggle = () => {
		localStorage.setItem(STORAGE_KEY, String(!collapsed));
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
			<Header onOpenMenu={() => setMenuOpen(true)} />
			<div className="flex min-h-0 flex-1">
				<aside
					aria-label="Sidebar"
					className="flex w-(--sidebar-width) flex-none flex-col overflow-hidden transition-[width] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none max-md:hidden"
				>
					<SidebarContent collapsed={collapsed} onToggle={toggle} />
				</aside>
				<div className="relative flex min-w-0 flex-1 flex-col border-t border-border bg-background md:rounded-tl-xl md:border-l">
					<div className="pointer-events-none absolute inset-x-0 top-0 z-20">
						{banner}
					</div>
					<main
						ref={mainRef}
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
