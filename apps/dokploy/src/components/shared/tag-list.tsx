import { Plus } from "lucide-react";
import { HandleTag } from "~/components/dashboard/settings/tags/handle-tag";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import { api } from "~/utils/api";

export interface Tag {
	id: string;
	name: string;
	color?: string;
}

interface Props {
	tags: Tag[];
	selectedTags: string[];
	onTagsChange: (tagIds: string[]) => void;
	onCreated?: (tagId: string) => void;
}

export const TagList = ({
	tags,
	selectedTags,
	onTagsChange,
	onCreated,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();

	const handleTagToggle = (tagId: string) =>
		onTagsChange(
			selectedTags.includes(tagId)
				? selectedTags.filter((id) => id !== tagId)
				: [...selectedTags, tagId],
		);

	return (
		<Command
			filter={(_, search, keywords) =>
				keywords?.[0]?.toLowerCase().includes(search.trim().toLowerCase())
					? 1
					: 0
			}
		>
			<CommandInput placeholder="Search tags" />
			<CommandList>
				<CommandEmpty className="py-4 text-muted-foreground">
					{tags.length === 0 ? "No tags yet." : "No tags found."}
				</CommandEmpty>
				<CommandGroup>
					{tags.map((tag) => (
						<CommandItem
							key={tag.id}
							value={tag.id}
							keywords={[tag.name]}
							data-checked={selectedTags.includes(tag.id)}
							onSelect={() => handleTagToggle(tag.id)}
							className="cursor-pointer"
						>
							<span
								aria-hidden
								className="size-2.5 flex-none rounded-full bg-muted-foreground"
								style={{ backgroundColor: tag.color }}
							/>
							<span className="truncate">{tag.name}</span>
						</CommandItem>
					))}
				</CommandGroup>
			</CommandList>
			{(selectedTags.length > 0 || permissions?.tag.create) && (
				<div className="-mx-1 flex items-center justify-between border-t border-border px-2 pt-1">
					{permissions?.tag.create && (
						<HandleTag
							onCreated={onCreated}
							trigger={
								<Button
									variant="ghost"
									size="sm"
									className="text-muted-foreground"
								>
									<Plus className="size-3.5" />
									New tag
								</Button>
							}
						/>
					)}
					{selectedTags.length > 0 && (
						<Button
							variant="ghost"
							size="sm"
							className="ml-auto text-muted-foreground"
							onClick={() => onTagsChange([])}
						>
							Clear
						</Button>
					)}
				</div>
			)}
		</Command>
	);
};
