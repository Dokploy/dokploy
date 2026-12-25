import { Menu, PanelLeft, Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { UpdateServerButton } from "~/components/layouts/update-server";
import { api } from "~/utils/api";

const HEADER_SLOT_ID = "header-slot";

// Pages put their own breadcrumb in the header row instead of a second bar.
export const HeaderSlot = ({ children }: { children: ReactNode }) => {
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	useEffect(() => setSlot(document.getElementById(HEADER_SLOT_ID)), []);
	return slot ? createPortal(children, slot) : null;
};

const openSearch = () =>
	document.dispatchEvent(
		new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true }),
	);

interface Props {
	onToggleSidebar: () => void;
	onOpenMobileSidebar: () => void;
}

export const Header = ({ onToggleSidebar, onOpenMobileSidebar }: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
			<div className="flex h-14 items-center gap-3 px-4">
				<button
					type="button"
					aria-label="Open menu"
					onClick={onOpenMobileSidebar}
					className="flex size-8 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:hidden"
				>
					<Menu className="size-4" />
				</button>
				<button
					type="button"
					aria-label="Toggle sidebar"
					title="Toggle sidebar (⌘B)"
					onClick={onToggleSidebar}
					className="flex size-8 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:hidden"
				>
					<PanelLeft className="size-4" />
				</button>
				<span aria-hidden className="h-4 w-px flex-none bg-border" />
				<div
					id={HEADER_SLOT_ID}
					className="flex min-w-0 flex-1 items-center gap-2"
				/>
				{!isCloud && permissions?.organization.update && <UpdateServerButton />}
				<button
					type="button"
					aria-label="Search"
					onClick={openSearch}
					className="flex h-[34px] flex-none items-center gap-2.5 rounded-md border border-border bg-card px-2.5 text-left text-sm text-muted-foreground hover:border-muted-foreground/30 hover:text-foreground lg:w-64"
				>
					<Search className="size-3.5" />
					<span className="flex-1 max-lg:hidden">Search or jump to…</span>
					<kbd className="rounded-md border border-input px-1.5 font-sans text-[11px] max-lg:hidden">
						⌘J
					</kbd>
				</button>
			</div>
		</header>
	);
};
