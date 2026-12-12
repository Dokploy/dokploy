import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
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
	const q = query.trim().toLowerCase();
	const matches = sections.filter(
		(section) => !q || section.label.toLowerCase().includes(q),
	);

	return (
		<div className="max-w-full flex-[0_0_288px] border-v2-line border-r max-[760px]:basis-full max-[760px]:border-r-0 max-[760px]:border-b">
			<nav
				aria-label="Settings"
				className="box-border flex flex-col gap-[18px] px-4 pt-6 pb-10 min-[761px]:sticky min-[761px]:top-[114px] min-[761px]:max-h-[calc(100vh-114px)] min-[761px]:overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#262626_transparent]"
			>
				<label className="flex h-9 flex-none items-center gap-2 rounded-md border border-v2-line-2 bg-v2-surface px-2.5 transition-colors focus-within:border-v2-border-strong hover:border-v2-border">
					<Search className="size-4 flex-none text-v2-faint" aria-hidden />
					<span className="sr-only">Search settings</span>
					<input
						type="search"
						placeholder="Search settings"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						className="min-w-0 flex-1 appearance-none bg-transparent text-[13px] text-v2-text outline-none placeholder:text-v2-faint [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				{SETTINGS_GROUPS.map((group) => {
					const items = matches.filter((section) => section.group === group);
					if (items.length === 0) return null;
					return (
						<div key={group} className="flex flex-none flex-col gap-px">
							<span className="v2-label px-2.5 pb-1.5 text-v2-faint">
								{group}
							</span>
							{items.map((section) => {
								const active = section.key === activeKey;
								return (
									<Link
										key={section.key}
										to="/v2/settings"
										search={{ section: section.key }}
										aria-current={active ? "page" : undefined}
										className={cn(
											"flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-sm text-v2-muted transition-colors hover:bg-[#0f0f0f] hover:text-v2-text",
											active && "bg-v2-hover text-v2-text hover:bg-v2-hover",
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
