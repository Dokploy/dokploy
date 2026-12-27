import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, Search } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { SETTINGS_GROUPS, type SETTINGS_SECTIONS } from "./sections";

export function SettingsNav({
	sections,
	activeKey,
}: {
	sections: typeof SETTINGS_SECTIONS;
	activeKey?: string;
}) {
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState(false);
	const navigate = useNavigate();
	const active = sections.find((section) => section.key === activeKey);
	const q = query.trim().toLowerCase();
	const matches = sections.filter(
		(section) =>
			!q ||
			section.label.toLowerCase().includes(q) ||
			section.description.toLowerCase().includes(q),
	);

	return (
		<div className="max-w-full flex-[0_0_288px] border-border border-r max-[760px]:basis-full max-[760px]:border-r-0 max-[760px]:border-b">
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className="flex h-12 w-full items-center gap-2.5 px-4 text-sm font-medium min-[761px]:hidden"
			>
				{active && <active.icon className="size-4 flex-none" aria-hidden />}
				<span className="flex-1 text-left">{active?.label ?? "Settings"}</span>
				<ChevronDown
					className={cn(
						"size-4 flex-none text-muted-foreground transition-transform",
						open && "rotate-180",
					)}
					aria-hidden
				/>
			</button>
			<nav
				aria-label="Settings"
				className={cn(
					"box-border flex flex-col gap-[18px] px-4 pt-6 pb-10 max-[760px]:pt-1 max-[760px]:pb-5 min-[761px]:sticky min-[761px]:top-[114px] min-[761px]:max-h-[calc(100vh-114px-var(--banner-height,0px))] min-[761px]:overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#262626_transparent]",
					!open && "max-[760px]:hidden",
				)}
			>
				<label className="app-field flex h-9 flex-none items-center gap-2 border px-2.5">
					<Search
						className="size-4 flex-none text-muted-foreground/70"
						aria-hidden
					/>
					<span className="sr-only">Search settings</span>
					<input
						type="search"
						placeholder="Search settings"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={(e) => {
							const first = matches[0];
							if (e.key !== "Enter" || !q || !first) return;
							setOpen(false);
							navigate({
								to: "/settings/$section",
								params: { section: first.key },
							});
						}}
						className="min-w-0 flex-1 appearance-none bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				{matches.length === 0 && (
					<p className="px-2.5 text-xs text-muted-foreground">
						No settings match.
					</p>
				)}
				{SETTINGS_GROUPS.map((group) => {
					const items = matches.filter((section) => section.group === group);
					if (items.length === 0) return null;
					return (
						<div key={group} className="flex flex-none flex-col gap-px">
							<span className="app-label px-2.5 pb-1.5 text-muted-foreground/70">
								{group}
							</span>
							{items.map((section) => {
								const isActive = section.key === activeKey;
								return (
									<Link
										key={section.key}
										to="/settings/$section"
										params={{ section: section.key }}
										onClick={() => setOpen(false)}
										aria-current={isActive ? "page" : undefined}
										className={cn(
											"flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
											isActive && "bg-accent text-foreground hover:bg-accent",
										)}
									>
										<section.icon className="size-4 flex-none" aria-hidden />
										{section.label}
									</Link>
								);
							})}
						</div>
					);
				})}
			</nav>
		</div>
	);
}
