import { LayoutGrid, List, Search } from "lucide-react";
import { TagFilter } from "~/components/shared/tag-filter";
import { ViewToggle } from "~/components/shared/view-toggle";
import { api } from "~/utils/api";

const VIEWS = [
	{ value: "grid", label: "Grid view", icon: LayoutGrid },
	{ value: "list", label: "List view", icon: List },
] as const;

interface Props {
	query: string;
	onQueryChange: (query: string) => void;
	tagIds: string[];
	onTagIdsChange: (tagIds: string[]) => void;
	view: "grid" | "list";
	onViewChange: (view: "grid" | "list") => void;
}

export const ProjectsToolbar = ({
	query,
	onQueryChange,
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
			<ViewToggle value={view} onChange={onViewChange} options={VIEWS} />
		</div>
	);
};
