import { Menu, PanelLeft } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ServerTime } from "~/components/layouts/server-time";
import { UpdateServerButton } from "~/components/layouts/update-server";
import { api } from "~/utils/api";

const HEADER_SLOT_ID = "header-slot";

// Pages put their own breadcrumb in the header row instead of a second bar.
export const HeaderSlot = ({ children }: { children: ReactNode }) => {
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	useEffect(() => setSlot(document.getElementById(HEADER_SLOT_ID)), []);
	return slot ? createPortal(children, slot) : null;
};

export const HeaderTitle = ({ children }: { children: ReactNode }) => (
	<HeaderSlot>
		<span className="truncate text-sm font-medium">{children}</span>
	</HeaderSlot>
);

interface Props {
	onToggleSidebar: () => void;
	onOpenMobileSidebar: () => void;
}

export const Header = ({ onToggleSidebar, onOpenMobileSidebar }: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<header className="[--text-sm:0.875rem] [--text-xs:0.75rem] sticky top-0 z-30 bg-background/85 backdrop-blur-md">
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
				<span
					aria-hidden
					className="h-4 w-px flex-none bg-border has-[+:empty]:hidden"
				/>
				<div
					id={HEADER_SLOT_ID}
					className="flex min-w-0 flex-1 items-center gap-2"
				/>
				{isCloud === false && <ServerTime />}
				{!isCloud && permissions?.organization.update && <UpdateServerButton />}
			</div>
		</header>
	);
};
