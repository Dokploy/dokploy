import { Menu } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { NotificationsMenu } from "~/components/layouts/notifications-menu";
import { OrganizationSwitcher } from "~/components/layouts/organization-switcher";
import { SearchButton } from "~/components/layouts/search-button";
import { ServerClock } from "~/components/layouts/server-clock";
import { UpdateServerButton } from "~/components/layouts/update-server";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const HEADER_SLOT_ID = "header-slot";

// Pages put their own context (breadcrumb, view tabs) in the header row instead of a second bar.
export const HeaderSlot = ({ children }: { children: ReactNode }) => {
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	useEffect(() => setSlot(document.getElementById(HEADER_SLOT_ID)), []);
	return slot ? createPortal(children, slot) : null;
};

export const Header = ({
	collapsed,
	onOpenMenu,
}: {
	collapsed: boolean;
	onOpenMenu: () => void;
}) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<header className="relative z-30 flex-none">
			<div className="flex h-14 items-center gap-3 px-4 md:pr-6">
				<button
					type="button"
					aria-label="Open menu"
					onClick={onOpenMenu}
					className="flex size-8 flex-none items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground md:hidden"
				>
					<Menu className="size-4" />
				</button>
				<OrganizationSwitcher
					collapsed={collapsed}
					className={cn("flex-none max-md:hidden", collapsed ? "w-8" : "w-56")}
				/>
				<div
					id={HEADER_SLOT_ID}
					className="flex min-w-0 items-center gap-2 self-stretch bg-sidebar empty:hidden"
				/>
				<span className="flex-1" />

				{!isCloud && permissions?.organization.update && <UpdateServerButton />}
				<SearchButton />
				{isCloud === false && <ServerClock />}
				<NotificationsMenu />
			</div>
		</header>
	);
};
