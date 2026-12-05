import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { resetPostHog } from "~/components/shared/analytics";
import { Logo } from "~/components/shared/logo";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { authClient } from "~/lib/auth-client";
import { getFallbackAvatarInitials } from "~/lib/utils";
import { api } from "~/utils/api";
import { v2Session } from "./classic-redirect";

const NAV = [
	{ to: "/v2/projects", label: "Projects" },
	{ to: "/v2/infrastructure", label: "Infrastructure" },
	{ to: "/v2/settings", label: "Settings" },
] as const;

const openSearch = () =>
	document.dispatchEvent(
		new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true }),
	);

export const Header = () => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: user } = api.user.get.useQuery();
	const { data: organizations } = api.organization.all.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();

	const fullName =
		`${user?.user?.firstName ?? ""} ${user?.user?.lastName ?? ""}`.trim();

	return (
		<header className="sticky top-0 z-30 border-b border-v2-line bg-black/85 backdrop-blur-md">
			<div className="flex h-14 items-center gap-4 px-5">
				<Link to="/v2/projects" aria-label="Home" className="flex-none">
					<Logo className="size-6" />
				</Link>
				<span aria-hidden className="text-lg text-v2-border-strong">
					/
				</span>

				<DropdownMenu>
					<DropdownMenuTrigger className="flex h-[34px] items-center gap-2 border border-transparent px-2 text-sm font-semibold hover:border-v2-border-strong hover:bg-v2-hover">
						<span className="flex size-5 items-center justify-center bg-v2-text text-[11px] font-bold text-black">
							{activeOrganization?.name?.charAt(0).toUpperCase()}
						</span>
						<span className="max-sm:hidden">{activeOrganization?.name}</span>
						<ChevronsUpDown className="size-3.5 text-v2-muted" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-72">
						<DropdownMenuLabel className="v2-label">
							Organizations
						</DropdownMenuLabel>
						{organizations?.map((org) => (
							<DropdownMenuItem
								key={org.id}
								className="h-11 gap-2.5"
								onSelect={async () => {
									await authClient.organization.setActive({
										organizationId: org.id,
									});
									window.location.reload();
								}}
							>
								<span className="flex size-7 flex-none items-center justify-center bg-v2-border text-xs font-bold">
									{org.name.charAt(0).toUpperCase()}
								</span>
								<span className="flex-1 truncate font-medium">{org.name}</span>
								{org.id === activeOrganization?.id && (
									<Check className="size-3.5" />
								)}
							</DropdownMenuItem>
						))}
						<DropdownMenuSeparator />
						<DropdownMenuItem asChild>
							<Link to="/v2/settings" search={{ section: "organization" }}>
								Organization settings
							</Link>
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>

				<nav
					aria-label="Primary"
					className="ml-3 flex self-stretch max-md:hidden"
				>
					{NAV.map((item) => (
						<Link
							key={item.to}
							to={item.to}
							className="flex items-center px-3 text-sm font-medium text-v2-muted transition-colors hover:text-v2-text"
							activeProps={{
								className: "text-v2-text! shadow-[inset_0_-1px_0_#fafafa]",
							}}
						>
							{item.label}
						</Link>
					))}
				</nav>

				<span className="flex-1" />

				<button
					type="button"
					onClick={openSearch}
					className="flex h-[34px] w-64 items-center gap-2.5 border border-v2-line-2 bg-v2-surface px-2.5 text-left text-sm text-v2-muted hover:border-v2-border-strong hover:text-v2-text max-md:hidden"
				>
					<Search className="size-3.5" />
					<span className="flex-1">Search or jump to…</span>
					<kbd className="border border-v2-border px-1.5 font-mono-v2 text-[11px]">
						⌘J
					</kbd>
				</button>

				<DropdownMenu>
					<DropdownMenuTrigger
						aria-label="Account menu"
						className="flex size-9 items-center justify-center border border-v2-border bg-v2-line text-xs font-semibold hover:border-v2-border-strong"
					>
						{getFallbackAvatarInitials(fullName || user?.user?.email)}
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-60">
						<DropdownMenuLabel className="flex flex-col gap-0.5 py-2.5">
							<span className="text-sm font-semibold">
								{fullName || "Account"}
							</span>
							<span className="text-xs font-normal text-v2-muted">
								{user?.user?.email}
							</span>
						</DropdownMenuLabel>
						<DropdownMenuSeparator />
						<DropdownMenuItem asChild>
							<Link to="/v2/settings" search={{ section: "profile" }}>
								Profile
							</Link>
						</DropdownMenuItem>
						<DropdownMenuItem asChild>
							<Link
								to="/dashboard/projects"
								onClick={() => {
									v2Session.active = false;
								}}
							>
								Switch to classic design
							</Link>
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem asChild>
							<a
								href="https://docs.dokploy.com/docs/core"
								target="_blank"
								rel="noreferrer"
							>
								Documentation ↗
							</a>
						</DropdownMenuItem>
						<DropdownMenuItem asChild>
							<a
								href="https://discord.gg/2tBnJ3jDJc"
								target="_blank"
								rel="noreferrer"
							>
								Support ↗
							</a>
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							onSelect={async () => {
								await authClient.signOut();
								resetPostHog();
								queryClient.clear();
								await navigate({ to: "/" });
							}}
						>
							Log out
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			<nav
				aria-label="Mobile"
				className="flex border-t border-v2-line md:hidden"
			>
				{NAV.map((item) => (
					<Link
						key={item.to}
						to={item.to}
						className="flex-1 py-2.5 text-center text-sm text-v2-muted"
						activeProps={{ className: "text-v2-text!" }}
					>
						{item.label}
					</Link>
				))}
			</nav>
		</header>
	);
};
