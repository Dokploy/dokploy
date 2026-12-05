import { Link, useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useState } from "react";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import type { SettingsSection } from "./sections";

interface Props {
	sections: SettingsSection[];
	activeKey?: string;
}

function groupSections(sections: SettingsSection[]) {
	const groups = new Map<string, SettingsSection[]>();
	for (const section of sections) {
		groups.set(section.group, [...(groups.get(section.group) ?? []), section]);
	}
	return [...groups];
}

export function SettingsNav({ sections, activeKey }: Props) {
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
	const term = query.trim().toLowerCase();
	const groups = groupSections(
		sections.filter((section) => section.label.toLowerCase().includes(term)),
	);

	return (
		<>
			<div className="border-b border-v2-line px-4 py-3 md:hidden">
				<Select
					value={activeKey}
					onValueChange={(section) =>
						navigate({ to: "/v2/settings", search: { section } })
					}
				>
					<SelectTrigger aria-label="Settings section" className="h-9 w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{groupSections(sections).map(([group, items]) => (
							<SelectGroup key={group}>
								<SelectLabel className="v2-label text-v2-faint">
									{group}
								</SelectLabel>
								{items.map((section) => (
									<SelectItem key={section.key} value={section.key}>
										{section.label}
									</SelectItem>
								))}
							</SelectGroup>
						))}
					</SelectContent>
				</Select>
			</div>

			<nav
				aria-label="Settings"
				className="flex w-72 flex-none flex-col gap-[18px] border-r border-v2-line px-4 pt-6 pb-10 max-md:hidden"
			>
				<label className="flex h-9 items-center gap-2 border border-v2-border bg-v2-surface-2 px-2.5">
					<Search className="size-3.5 text-v2-muted" aria-hidden="true" />
					<span className="sr-only">Search settings</span>
					<input
						type="search"
						placeholder="Search settings"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						className="min-w-0 flex-1 bg-transparent text-[13px] text-v2-text outline-none placeholder:text-v2-faint"
					/>
				</label>
				{groups.map(([group, items]) => (
					<div key={group} className="flex flex-col gap-px">
						<span className="v2-label px-2.5 pb-1.5 text-v2-faint">
							{group}
						</span>
						{items.map((section) => (
							<Link
								key={section.key}
								to="/v2/settings"
								search={{ section: section.key }}
								aria-current={section.key === activeKey ? "page" : undefined}
								className={cn(
									"flex h-[34px] items-center gap-2.5 px-2.5 text-sm text-v2-muted transition-colors hover:bg-[#0f0f0f] hover:text-v2-text",
									section.key === activeKey && "bg-v2-hover text-v2-text",
								)}
							>
								<section.icon className="size-4 flex-none" aria-hidden="true" />
								{section.label}
							</Link>
						))}
					</div>
				))}
				{groups.length === 0 && (
					<p className="px-2.5 text-[13px] text-v2-muted">
						No settings match this search.
					</p>
				)}
			</nav>
		</>
	);
}
