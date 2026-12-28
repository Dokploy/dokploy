import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
	ArrowUpRight,
	BookOpen,
	ChevronsUpDown,
	CreditCard,
	LifeBuoy,
	LogOut,
	Palette,
	Search,
	User,
} from "lucide-react";
import { resetPostHog } from "~/components/shared/analytics";
import { UserAvatar } from "~/components/shared/user-avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { authClient } from "~/lib/auth-client";
import { clearPricingSelection } from "~/lib/pricing-selection";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useWhitelabeling } from "~/utils/hooks/use-whitelabeling";
import { ThemeSwitcher } from "./theme-switcher";

const openSearch = () =>
	document.dispatchEvent(
		new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true }),
	);

export const UserMenu = ({ collapsed }: { collapsed: boolean }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: user } = api.user.get.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { config: whitelabeling } = useWhitelabeling();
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
							<span className="truncate text-[14px] font-medium">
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
				<DropdownMenuLabel className="flex flex-col py-1.5">
					<span className="text-sm font-semibold">{fullName || "Account"}</span>
					<span className="text-xs font-normal text-muted-foreground">
						{user?.user?.email}
					</span>
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild className="h-7">
					<Link to="/settings/$section" params={{ section: "profile" }}>
						<User className="text-muted-foreground" />
						Profile
					</Link>
				</DropdownMenuItem>
				{isCloud && user?.role === "owner" && (
					<DropdownMenuItem asChild className="h-7">
						<Link to="/settings/$section" params={{ section: "billing" }}>
							<CreditCard className="text-muted-foreground" />
							Billing
						</Link>
					</DropdownMenuItem>
				)}
				<DropdownMenuSeparator />
				<DropdownMenuItem className="h-7" onSelect={openSearch}>
					<Search className="text-muted-foreground" />
					Search
					<DropdownMenuShortcut>⌘J</DropdownMenuShortcut>
				</DropdownMenuItem>
				<div className="flex h-7 items-center justify-between px-1.5 text-sm">
					<span className="flex items-center gap-1.5">
						<Palette className="size-3.5 text-muted-foreground" />
						Theme
					</span>
					<ThemeSwitcher />
				</div>
				<DropdownMenuSeparator />
				<DropdownMenuItem asChild className="h-7">
					<a
						href={
							whitelabeling?.docsUrl || "https://docs.dokploy.com/docs/core"
						}
						target="_blank"
						rel="noreferrer"
					>
						<BookOpen className="text-muted-foreground" />
						Documentation
						<ArrowUpRight className="ml-auto size-3.5 text-muted-foreground" />
					</a>
				</DropdownMenuItem>
				<DropdownMenuItem asChild className="h-7">
					<a
						href={
							whitelabeling?.supportUrl ||
							"https://discord.com/invite/2tBnJ3jDJc"
						}
						target="_blank"
						rel="noreferrer"
					>
						<LifeBuoy className="text-muted-foreground" />
						Support
						<ArrowUpRight className="ml-auto size-3.5 text-muted-foreground" />
					</a>
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					className="h-7"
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
