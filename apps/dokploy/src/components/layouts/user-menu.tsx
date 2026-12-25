import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronsUpDown, LogOut, Palette, Settings, User } from "lucide-react";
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

export const UserMenu = ({ collapsed }: { collapsed: boolean }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: user } = api.user.get.useQuery();
	const fullName =
		`${user?.user?.firstName ?? ""} ${user?.user?.lastName ?? ""}`.trim();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label="Account menu"
				className={cn(
					"flex h-11 w-full items-center gap-2.5 rounded-md px-1.5 text-left transition-colors hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent",
					collapsed && "justify-center",
				)}
			>
				<UserAvatar
					image={user?.user?.image}
					name={fullName || user?.user?.email || ""}
					className="size-7 flex-none [&_[data-slot=avatar-fallback]]:bg-border [&_[data-slot=avatar-fallback]]:text-xs [&_[data-slot=avatar-fallback]]:font-semibold [&_[data-slot=avatar-fallback]]:text-foreground"
				/>
				{!collapsed && (
					<>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="truncate text-[13px] font-medium">
								{fullName || "Account"}
							</span>
							<span className="truncate text-xs text-muted-foreground">
								{user?.user?.email}
							</span>
						</span>
						<ChevronsUpDown className="size-3.5 flex-none text-muted-foreground" />
					</>
				)}
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" side="top" className="w-60">
				<DropdownMenuLabel className="flex flex-col gap-0.5 py-2.5">
					<span className="text-sm font-semibold">{fullName || "Account"}</span>
					<span className="text-xs font-normal text-muted-foreground">
						{user?.user?.email}
					</span>
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild className="h-8">
					<Link to="/settings/$section" params={{ section: "profile" }}>
						<User className="text-muted-foreground" />
						Profile
					</Link>
				</DropdownMenuItem>
				<DropdownMenuItem asChild className="h-8">
					<Link to="/settings">
						<Settings className="text-muted-foreground" />
						Settings
					</Link>
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<div className="flex h-8 items-center justify-between px-1.5 text-sm">
					<span className="flex items-center gap-1.5">
						<Palette className="size-4 text-muted-foreground" />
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
