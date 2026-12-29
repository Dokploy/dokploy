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

export type ProjectView = "grid" | "list";

interface Props {
	query: string;
	onQueryChange: (query: string) => void;
	tagIds: string[];
	onTagIdsChange: (tagIds: string[]) => void;
	sort: string;
	onSortChange: (sort: string) => void;
	view: ProjectView;
	onViewChange: (view: ProjectView) => void;
}

const ON = "bg-accent text-foreground";
const OFF = "text-muted-foreground hover:text-foreground";

export const ProjectsToolbar = ({
	query,
	onQueryChange,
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
		<div className="flex flex-wrap items-center gap-2.5">
			<label className="app-field flex h-9 max-w-xs flex-[1_1_160px] items-center gap-2.5 border px-3">
				<Search className="size-3.5 flex-none text-muted-foreground" />
				<span className="sr-only">Search projects</span>
				<input
					type="search"
					value={query}
					onChange={(e) => onQueryChange(e.target.value)}
					placeholder="Search projects or services"
					autoComplete="off"
					className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
				/>
			</label>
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
					<SelectItem value="errors-desc">Failed first</SelectItem>
				</SelectContent>
			</Select>
			<div className="ml-auto flex h-9 gap-0.5 rounded-lg border border-input p-0.5">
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
			"flex w-8 items-center justify-center rounded-[5px] transition-colors",
			active ? ON : OFF,
		)}
	>
		{children}
	</button>
);
