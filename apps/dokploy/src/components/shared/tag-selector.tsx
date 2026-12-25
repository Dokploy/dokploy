import { ChevronsUpDown, X } from "lucide-react";
import * as React from "react";
import { TagBadge } from "~/components/shared/tag-badge";
import { type Tag, TagList } from "~/components/shared/tag-list";
import { Button } from "~/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

interface TagSelectorProps {
	tags: Tag[];
	selectedTags: string[];
	onTagsChange: (tagIds: string[]) => void;
	placeholder?: string;
	className?: string;
	disabled?: boolean;
}

export function TagSelector({
	tags,
	selectedTags,
	onTagsChange,
	placeholder = "Select tags...",
	className,
	disabled = false,
}: TagSelectorProps) {
	const [open, setOpen] = React.useState(false);

	const handleTagRemove = (tagId: string, e?: React.MouseEvent) => {
		e?.stopPropagation();
		onTagsChange(selectedTags.filter((id) => id !== tagId));
	};

	const selectedTagObjects = tags.filter((tag) =>
		selectedTags.includes(tag.id),
	);

	return (
		<div className={cn("w-full", className)}>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<Button
						variant="outline"
						aria-expanded={open}
						className={cn(
							"w-full justify-between min-h-10 h-auto bg-input",
							disabled && "cursor-not-allowed opacity-50",
						)}
						disabled={disabled}
					>
						<div className="flex min-w-0 flex-1 flex-wrap gap-1">
							{selectedTagObjects.length > 0 ? (
								selectedTagObjects.map((tag) => (
									<TagBadge
										key={tag.id}
										name={tag.name}
										color={tag.color}
										className="flex items-center gap-1 pr-1"
									>
										{/* Not a button: it sits inside the trigger button. Keyboard users unselect from the list. */}
										<span
											aria-hidden
											onClick={(e) => {
												if (!disabled) handleTagRemove(tag.id, e);
											}}
											onPointerDown={(e) => e.stopPropagation()}
											className="ml-1 rounded-full hover:opacity-70"
										>
											<X className="h-3 w-3" />
										</span>
									</TagBadge>
								))
							) : (
								<span className="text-muted-foreground">{placeholder}</span>
							)}
						</div>
						<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
					</Button>
				</PopoverTrigger>
				<PopoverContent
					className="w-[var(--radix-popover-trigger-width)] gap-0 p-0"
					align="start"
				>
					<TagList
						tags={tags}
						selectedTags={selectedTags}
						onTagsChange={onTagsChange}
						onCreated={(tagId) => onTagsChange([...selectedTags, tagId])}
					/>
				</PopoverContent>
			</Popover>
		</div>
	);
}
