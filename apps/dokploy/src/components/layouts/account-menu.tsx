import { Link } from "@tanstack/react-router";
import {
	EllipsisVertical,
	LogOut,
	Palette,
	Smartphone,
	User,
} from "lucide-react";
import { UserAvatar } from "~/components/shared/user-avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useSignOut } from "~/utils/hooks/use-sign-out";
import { ThemeSwitcher } from "./theme-switcher";

interface Props {
	collapsed?: boolean;
	onNavigate?: () => void;
}

export const AccountMenu = ({ collapsed = false, onNavigate }: Props) => {
	const signOut = useSignOut();
	const { data: user } = api.user.get.useQuery();

	const fullName =
		`${user?.user?.firstName ?? ""} ${user?.user?.lastName ?? ""}`.trim();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label="Account menu"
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
				<DropdownMenuItem className="h-8" onSelect={signOut}>
					<LogOut className="text-muted-foreground" />
					Log out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
