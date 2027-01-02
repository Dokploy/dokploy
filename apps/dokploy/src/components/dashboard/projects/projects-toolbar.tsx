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

interface Props {
	query: string;
	onQueryChange: (query: string) => void;
	tagIds: string[];
	onTagIdsChange: (tagIds: string[]) => void;
	sort: string;
	onSortChange: (sort: string) => void;
	view: "grid" | "list";
	onViewChange: (view: "grid" | "list") => void;
}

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
		<div className="flex flex-wrap items-center gap-3">
			<label className="app-field flex h-10 basis-full items-center sm:max-w-[380px] sm:flex-[1_1_280px] gap-2.5 border px-3">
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
			{tags && (tags.length > 0 || permissions?.tag.create) && (
				<TagFilter
					tags={tags.map((tag) => ({
						id: tag.tagId,
						name: tag.name,
						color: tag.color ?? undefined,
					}))}
					selectedTags={tagIds}
					onTagsChange={onTagIdsChange}
					className="max-sm:order-1"
				/>
			)}
			<Select value={sort} onValueChange={onSortChange}>
				<SelectTrigger
					size="sm"
					aria-label="Sort projects"
					className="min-w-0 max-sm:flex-1 sm:w-44"
				>
					<ArrowUpDown className="size-3.5 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate text-left">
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
			<span className="flex-1 max-sm:hidden" />
			<div className="flex border border-input overflow-hidden rounded-lg max-sm:order-2">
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
			"inline-flex h-[34px] w-10 items-center justify-center outline-none transition-colors first:rounded-l-[7px] last:rounded-r-[7px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
			active
				? "bg-foreground/10 text-foreground"
				: "text-muted-foreground hover:text-foreground",
		)}
	>
		{children}
	</button>
);
