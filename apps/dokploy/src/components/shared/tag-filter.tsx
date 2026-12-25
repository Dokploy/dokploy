import { Tags } from "lucide-react";
import * as React from "react";
import { type Tag, TagList } from "~/components/shared/tag-list";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

interface TagFilterProps {
	tags: Tag[];
	selectedTags: string[];
	onTagsChange: (tagIds: string[]) => void;
	className?: string;
}

export function TagFilter({
	tags,
	selectedTags,
	onTagsChange,
	className,
}: TagFilterProps) {
	const [open, setOpen] = React.useState(false);

	return (
		<div className={cn("flex items-center gap-2", className)}>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<button
						type="button"
						className={cn(
							"flex h-9 items-center gap-1.5 rounded-md border px-3 font-sans text-[11px] uppercase tracking-[0.08em] transition-colors",
							selectedTags.length > 0
								? "border-border bg-foreground/10 text-foreground"
								: "border-input text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground",
						)}
					>
						<Tags className="size-3.5" />
						Tags
						{selectedTags.length > 0 && (
							<span className="tabular-nums">· {selectedTags.length}</span>
						)}
					</button>
				</PopoverTrigger>
				<PopoverContent className="w-60 gap-0 p-0" align="start">
					<TagList
						tags={tags}
						selectedTags={selectedTags}
						onTagsChange={onTagsChange}
					/>
				</PopoverContent>
			</Popover>
		</div>
	);
}
