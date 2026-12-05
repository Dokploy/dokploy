import { LayoutGridIcon, ListIcon, SearchIcon } from "lucide-react";
import { TagFilter } from "~/components/shared/tag-filter";
import { Button } from "~/components/ui/button";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from "~/components/ui/input-group";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

export const FILTERS = ["all", "deploying", "failing"] as const;
export const VIEWS = ["grid", "list"] as const;

interface Props {
	query: string;
	onQueryChange: (query: string) => void;
	filter: (typeof FILTERS)[number];
	onFilterChange: (filter: (typeof FILTERS)[number]) => void;
	view: (typeof VIEWS)[number];
	onViewChange: (view: (typeof VIEWS)[number]) => void;
	tagIds: string[];
	onTagIdsChange: (tagIds: string[]) => void;
}

export const ProjectsToolbar = ({
	query,
	onQueryChange,
	filter,
	onFilterChange,
	view,
	onViewChange,
	tagIds,
	onTagIdsChange,
}: Props) => {
	const { data: tags } = api.tag.all.useQuery();

	return (
		<div className="flex flex-wrap items-center gap-3">
			<InputGroup className="h-10 max-w-[380px] flex-[1_1_280px] rounded-none border-v2-border bg-v2-surface-2 dark:bg-v2-surface-2">
				<InputGroupAddon className="pl-3">
					<SearchIcon className="text-v2-muted" />
				</InputGroupAddon>
				<InputGroupInput
					type="search"
					aria-label="Search projects"
					placeholder="Search projects"
					value={query}
					onChange={(e) => onQueryChange(e.target.value)}
					autoComplete="off"
					className="text-sm placeholder:text-v2-faint"
				/>
			</InputGroup>

			<div role="group" aria-label="Filter" className="flex flex-wrap gap-1.5">
				{FILTERS.map((id) => (
					<Button
						key={id}
						variant="outline"
						aria-pressed={filter === id}
						onClick={() => onFilterChange(id)}
						className={cn(
							"v2-label h-9 border-v2-border bg-transparent px-3 dark:bg-transparent hover:border-[#404040] hover:text-v2-text dark:hover:bg-transparent",
							filter === id &&
								"border-v2-text bg-v2-text text-black hover:text-black dark:bg-v2-text dark:hover:bg-v2-text",
						)}
					>
						{id}
					</Button>
				))}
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
			</div>

			<span className="flex-1" />

			<div role="group" aria-label="View" className="flex border border-v2-border">
				{VIEWS.map((id) => (
					<Button
						key={id}
						variant="ghost"
						aria-label={id === "grid" ? "Grid view" : "List view"}
						aria-pressed={view === id}
						onClick={() => onViewChange(id)}
						className={cn(
							"h-[34px] w-10 text-v2-muted hover:text-v2-text",
							view === id &&
								"bg-v2-text text-black hover:bg-v2-text hover:text-black dark:hover:bg-v2-text",
						)}
					>
						{id === "grid" ? <LayoutGridIcon /> : <ListIcon />}
					</Button>
				))}
			</div>
		</div>
	);
};
