import { ArrowUpDown, LayoutGrid, List, Search } from "lucide-react";
import { TagFilter } from "~/components/shared/tag-filter";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const FILTERS = [
	{ id: "all", label: "All" },
	{ id: "deploying", label: "Deploying" },
	{ id: "failing", label: "Failing" },
] as const;

export type Filter = (typeof FILTERS)[number]["id"];

interface Props {
	query: string;
	onQueryChange: (query: string) => void;
	filter: Filter;
	onFilterChange: (filter: Filter) => void;
	tagIds: string[];
	onTagIdsChange: (tagIds: string[]) => void;
	sort: string;
	onSortChange: (sort: string) => void;
	view: "grid" | "list";
	onViewChange: (view: "grid" | "list") => void;
}

const CHIP =
	"h-9 border px-3 font-sans text-[11px] tracking-[0.08em] uppercase transition-colors rounded-md";
const CHIP_OFF =
	"border-input text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground";
const CHIP_ON = "border-border bg-foreground/10 text-foreground";

export const ProjectsToolbar = ({
	query,
	onQueryChange,
	filter,
	onFilterChange,
	tagIds,
	onTagIdsChange,
	sort,
	onSortChange,
	view,
	onViewChange,
}: Props) => {
	const { data: tags } = api.tag.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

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
			<div className="flex flex-wrap gap-1.5">
				{FILTERS.map((f) => (
					<button
						key={f.id}
						type="button"
						aria-pressed={filter === f.id}
						onClick={() => onFilterChange(f.id)}
						className={cn(CHIP, filter === f.id ? CHIP_ON : CHIP_OFF)}
					>
						{f.label}
					</button>
				))}
			</div>
			{tags && (tags.length > 0 || permissions?.tag.create) && (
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
			<Select value={sort} onValueChange={onSortChange}>
				<SelectTrigger size="sm" aria-label="Sort projects" className="w-44">
					<ArrowUpDown className="size-3.5 text-muted-foreground" />
					<span className="flex-1 text-left">
						<SelectValue />
					</span>
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="name-asc">Name (A-Z)</SelectItem>
					<SelectItem value="name-desc">Name (Z-A)</SelectItem>
					<SelectItem value="createdAt-desc">Newest first</SelectItem>
					<SelectItem value="createdAt-asc">Oldest first</SelectItem>
					<SelectItem value="services-desc">Most services</SelectItem>
					<SelectItem value="services-asc">Least services</SelectItem>
				</SelectContent>
			</Select>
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
			"inline-flex h-[34px] w-10 items-center justify-center transition-colors",
			active
				? "bg-foreground/10 text-foreground"
				: "text-muted-foreground hover:text-foreground",
		)}
	>
		{children}
	</button>
);
