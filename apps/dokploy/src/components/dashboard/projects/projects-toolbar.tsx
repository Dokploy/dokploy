import { LayoutGrid, List, Search } from "lucide-react";
import { TagFilter } from "~/components/shared/tag-filter";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { StatusDot } from "./status-dot";

const FILTERS = [
	{ id: "all", label: "All", status: undefined },
	{ id: "deploying", label: "Deploying", status: "running" },
	{ id: "failing", label: "Failing", status: "error" },
] as const;

export type Filter = (typeof FILTERS)[number]["id"];

interface Props {
	query: string;
	onQueryChange: (query: string) => void;
	filter: Filter;
	onFilterChange: (filter: Filter) => void;
	counts: Record<Filter, number>;
	tagIds: string[];
	onTagIdsChange: (tagIds: string[]) => void;
	view: "grid" | "list";
	onViewChange: (view: "grid" | "list") => void;
}

export const ProjectsToolbar = ({
	query,
	onQueryChange,
	filter,
	onFilterChange,
	counts,
	tagIds,
	onTagIdsChange,
	view,
	onViewChange,
}: Props) => {
	const { data: tags } = api.tag.all.useQuery();

	return (
		<div className="flex flex-wrap items-center gap-3">
			<label className="app-field flex h-10 max-w-[380px] flex-[1_1_280px] items-center gap-2.5 border px-3">
				<Search className="size-4 flex-none text-muted-foreground" />
				<span className="sr-only">Search projects</span>
				<input
					type="search"
					value={query}
					onChange={(e) => onQueryChange(e.target.value)}
					placeholder="Search projects"
					autoComplete="off"
					className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
				/>
			</label>
			<div className="flex h-10 divide-x divide-input overflow-hidden rounded-lg border border-input">
				{FILTERS.map((f) => (
					<button
						key={f.id}
						type="button"
						aria-pressed={filter === f.id}
						onClick={() => onFilterChange(f.id)}
						className={cn(
							"inline-flex items-center gap-2 px-3.5 text-[13px] transition-colors max-sm:px-3",
							filter === f.id
								? "bg-foreground/10 text-foreground"
								: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
						)}
					>
						{f.status && counts[f.id] > 0 && <StatusDot status={f.status} />}
						{f.label}
						<span
							className={cn(
								"text-xs tabular-nums max-sm:hidden",
								filter === f.id
									? "text-muted-foreground"
									: "text-muted-foreground/60",
							)}
						>
							{counts[f.id]}
						</span>
					</button>
				))}
			</div>
			{tags && tags.length > 0 && (
				<TagFilter
					tags={tags.map((tag) => ({
						id: tag.tagId,
						name: tag.name,
						color: tag.color ?? undefined,
					}))}
					selectedTags={tagIds}
					onTagsChange={onTagIdsChange}
				/>
			)}
			<span className="flex-1" />
			<div className="flex border border-input overflow-hidden rounded-lg">
				<ViewButton
					label="Grid view"
					active={view === "grid"}
					onClick={() => onViewChange("grid")}
				>
					<LayoutGrid className="size-4" />
				</ViewButton>
				<ViewButton
					label="List view"
					active={view === "list"}
					onClick={() => onViewChange("list")}
				>
					<List className="size-4" />
				</ViewButton>
			</div>
		</div>
	);
};

interface ViewButtonProps {
	label: string;
	active: boolean;
	onClick: () => void;
	children: React.ReactNode;
}

const ViewButton = ({ label, active, onClick, children }: ViewButtonProps) => (
	<button
		type="button"
		aria-label={label}
		aria-pressed={active}
		onClick={onClick}
		className={cn(
			"inline-flex h-[38px] w-10 items-center justify-center transition-colors",
			active
				? "bg-foreground/10 text-foreground"
				: "text-muted-foreground hover:text-foreground",
		)}
	>
		{children}
	</button>
);
