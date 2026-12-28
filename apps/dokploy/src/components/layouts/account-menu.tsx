import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
	EllipsisVertical,
	LogOut,
	Palette,
	Smartphone,
	User,
} from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { resetPostHog } from "~/components/shared/analytics";
import { UserAvatar } from "~/components/shared/user-avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { authClient } from "~/lib/auth-client";
import { clearPricingSelection } from "~/lib/pricing-selection";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ThemeSwitcher } from "./theme-switcher";

// A little longer than the sidebar takes to change width.
const SIDEBAR_SETTLE_MS = 400;

interface Props {
	collapsed?: boolean;
	onNavigate?: () => void;
}

export const AccountMenu = ({ collapsed = false, onNavigate }: Props) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: user } = api.user.get.useQuery();
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);

	const toggledAt = useRef(Number.NEGATIVE_INFINITY);
	const previousCollapsed = useRef(collapsed);

	useEffect(() => () => clearTimeout(hoverTimer.current), []);

	useEffect(() => {
		if (previousCollapsed.current === collapsed) return;
		previousCollapsed.current = collapsed;
		toggledAt.current = performance.now();
		clearTimeout(hoverTimer.current);
	}, [collapsed]);

	// The close delay lets the pointer cross the gap between the button and the menu.
	const hover = (next: boolean) => (e: PointerEvent) => {
		if (e.pointerType !== "mouse") return;
		// Expanding the sidebar moves this button under a pointer that was on the toggle.
		if (next && performance.now() - toggledAt.current < SIDEBAR_SETTLE_MS) {
			return;
		}
		clearTimeout(hoverTimer.current);
		hoverTimer.current = setTimeout(() => setOpen(next), next ? 80 : 200);
	};

	const fullName =
		`${user?.user?.firstName ?? ""} ${user?.user?.lastName ?? ""}`.trim();

	return (
		<DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
			<DropdownMenuTrigger
				ref={triggerRef}
				aria-label="Account menu"
				onPointerEnter={hover(true)}
				onPointerLeave={hover(false)}
				onPointerDown={(e) => {
					// Hovering already opened it, so a click would toggle it closed.
					if (open && e.pointerType === "mouse") e.preventDefault();
				}}
				className={cn(
					"flex h-10 w-full min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-input px-2 text-left text-sm font-medium outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-sidebar-accent",
					collapsed && "size-8 flex-none justify-center px-0",
				)}
			>
				<UserAvatar
					image={user?.user?.image}
					name={fullName || user?.user?.email || ""}
					className="size-6 flex-none [&_[data-slot=avatar-fallback]]:bg-border [&_[data-slot=avatar-fallback]]:text-[10px] [&_[data-slot=avatar-fallback]]:font-semibold [&_[data-slot=avatar-fallback]]:text-foreground"
				/>
				{!collapsed && (
					<>
						<span className="min-w-0 flex-1 truncate">
							{fullName || user?.user?.email || "Account"}
						</span>
						<EllipsisVertical className="size-4 flex-none text-muted-foreground" />
					</>
				)}
			</DropdownMenuTrigger>
			<DropdownMenuContent
				side="top"
				align="start"
				className="w-[max(14rem,var(--radix-dropdown-menu-trigger-width))]"
				onInteractOutside={(e) => {
					// The button handles its own clicks.
					if (triggerRef.current?.contains(e.target as Node))
						e.preventDefault();
				}}
				onPointerEnter={hover(true)}
				onPointerLeave={hover(false)}
			>
				<DropdownMenuLabel className="flex flex-col gap-0.5 py-2.5">
					<span className="text-sm font-semibold">{fullName || "Account"}</span>
					<span className="text-xs font-normal text-muted-foreground">
						{user?.user?.email}
					</span>
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild className="h-8">
					<Link onClick={onNavigate} to="/profile/setting">
						<User className="text-muted-foreground" />
						Profile
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild className="h-8">
					<Link onClick={onNavigate} to="/profile/sessions">
						<Smartphone className="text-muted-foreground" />
						Sessions
					</Link>
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<div className="flex h-8 items-center justify-between px-1.5 text-sm">
					<span className="flex items-center gap-1.5">
						<Palette className="size-3.5 text-muted-foreground" />
						Theme
					</span>
					<ThemeSwitcher />
				</div>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					className="h-8"
					onSelect={async () => {
						clearPricingSelection();
						await authClient.signOut();
						resetPostHog();
						queryClient.clear();
						await navigate({ to: "/" });
					}}
				>
					<LogOut className="text-muted-foreground" />
					Log out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
