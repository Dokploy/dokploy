import { Tags } from "lucide-react";
import * as React from "react";
import { HandleTag } from "~/components/dashboard/settings/tags/handle-tag";
import { TagBadge } from "~/components/shared/tag-badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

export interface Tag {
	id: string;
	name: string;
	color?: string;
}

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

	const handleTagToggle = (tagId: string) => {
		if (selectedTags.includes(tagId)) {
			onTagsChange(selectedTags.filter((id) => id !== tagId));
		} else {
			onTagsChange([...selectedTags, tagId]);
		}
	};

	return (
		<div className={cn("flex items-center gap-2", className)}>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<button
						type="button"
						className={cn(
							"flex h-9 items-center gap-1.5 rounded-md border px-3 font-sans text-[11px] uppercase tracking-[0.08em] transition-colors",
							selectedTags.length > 0
								? "border-muted-foreground/40 bg-foreground/10 text-foreground"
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
				<PopoverContent className="w-64 p-0" align="start">
					<Command>
						{tags.length > 0 && <CommandInput placeholder="Search tags..." />}
						<CommandList>
							<CommandEmpty>
								<span className="text-muted-foreground">
									{tags.length === 0
										? "No tags created yet."
										: "No tags found."}
								</span>
							</CommandEmpty>
							<CommandGroup>
								{tags.map((tag) => {
									const isSelected = selectedTags.includes(tag.id);
									return (
										<CommandItem
											key={tag.id}
											onSelect={() => handleTagToggle(tag.id)}
											className="cursor-pointer"
										>
											<Checkbox
												checked={isSelected}
												className="mr-2"
												onCheckedChange={() => handleTagToggle(tag.id)}
											/>
											<TagBadge name={tag.name} color={tag.color} />
										</CommandItem>
									);
								})}
							</CommandGroup>
						</CommandList>
						<div
							className={cn(
								"-mx-1 mt-1 flex items-center border-t px-2 pt-2 pb-1",
								selectedTags.length > 0 ? "justify-between" : "justify-center",
							)}
						>
							{selectedTags.length > 0 && (
								<Button
									variant="ghost"
									size="sm"
									onClick={() => onTagsChange([])}
								>
									Clear
								</Button>
							)}
							<HandleTag />
						</div>
					</Command>
				</PopoverContent>
			</Popover>
		</div>
	);
}
