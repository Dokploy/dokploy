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
		<nav
			aria-label="Settings"
			className="box-border flex max-w-full flex-[0_0_288px] flex-col gap-[18px] border-v2-line border-r px-4 pt-6 pb-10 max-[760px]:basis-full max-[760px]:border-r-0 max-[760px]:border-b"
		>
			<label className="flex h-9 items-center gap-2 border border-v2-border bg-v2-surface-2 px-2.5 rounded-md">
				<Search className="size-3.5 text-v2-muted" aria-hidden />
				<span className="sr-only">Search settings</span>
				<input
					type="search"
					placeholder="Search settings"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					className="min-w-0 flex-1 bg-transparent text-[13px] text-v2-text outline-none placeholder:text-v2-faint"
				/>
			</label>
			{SETTINGS_GROUPS.map((group) => {
				const items = matches.filter((section) => section.group === group);
				if (items.length === 0) return null;
				return (
					<div key={group} className="flex flex-col gap-px">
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
										"flex h-[34px] items-center gap-2.5 px-2.5 text-sm text-v2-muted transition-colors hover:bg-[#0f0f0f] hover:text-v2-text",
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
	);
}
