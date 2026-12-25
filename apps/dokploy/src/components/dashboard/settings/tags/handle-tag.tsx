import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { BillingLink } from "~/components/shared/alert-block";
import { TagBadge } from "~/components/shared/tag-badge";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

const TagSchema = z.object({
	name: z
		.string()
		.min(1, "Tag name is required")
		.max(50, "Tag name must be less than 50 characters")
		.refine(
			(name) => {
				const trimmedName = name.trim();
				const validNameRegex =
					/^[\p{L}\p{N}_-][\p{L}\p{N}\s_.-]*[\p{L}\p{N}_-]$/u;
				return validNameRegex.test(trimmedName);
			},
			{
				message:
					"Tag name must start and end with a letter, number, hyphen or underscore. Spaces are allowed in between.",
			},
		)
		.transform((name) => name.trim()),
	color: z.string().optional(),
});

type Tag = z.infer<typeof TagSchema>;

interface HandleTagProps {
	tagId?: string;
	onCreated?: (tagId: string) => void;
	trigger?: ReactNode;
}

export const HandleTag = ({ tagId, onCreated, trigger }: HandleTagProps) => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const colorInputRef = useRef<HTMLInputElement>(null);

	const { mutateAsync, error, isError } = tagId
		? api.tag.update.useMutation()
		: api.tag.create.useMutation();

	const { data: tag } = api.tag.one.useQuery(
		{
			tagId: tagId || "",
		},
		{
			enabled: !!tagId,
		},
	);

	const form = useForm<Tag>({
		defaultValues: {
			name: "",
			color: "#3b82f6",
		},
		resolver: zodResolver(TagSchema),
	});

	useEffect(() => {
		if (tag) {
			form.reset({
				name: tag.name ?? "",
				color: tag.color ?? "#3b82f6",
			});
		} else {
			form.reset({
				name: "",
				color: "#3b82f6",
			});
		}
	}, [form, form.reset, tag]);

	const onSubmit = async (data: Tag) => {
		await mutateAsync({
			name: data.name,
			color: data.color,
			tagId: tagId || "",
		})
			.then(async (result) => {
				await utils.tag.all.invalidate();
				if (!tagId && result?.tagId) {
					onCreated?.(result.tagId);
				}
				toast.success(tagId ? "Tag updated" : "Tag created");
				setIsOpen(false);
				form.reset();
			})
			.catch(() => {
				toast.error(tagId ? "Error updating tag" : "Error creating tag");
			});
	};

	const colorValue = form.watch("color");

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{trigger ? (
					trigger
				) : tagId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="xs">
						<Plus className="size-3.5" />
						Add tag
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>{tagId ? "Edit tag" : "Add tag"}</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					{/*
					 * This dialog can be rendered inside another form (e.g. the tag
					 * selector in the project dialog). React propagates events through the
					 * React tree, not the DOM tree, so without stopPropagation submitting
					 * this form would also submit the outer one.
					 */}
					<form
						id="hook-form-tag"
						onSubmit={(e) => {
							e.stopPropagation();
							form.handleSubmit(onSubmit)(e);
						}}
						className="grid w-full gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="Production" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="color"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Color</FormLabel>
										<FormControl>
											<div className="relative">
												<button
													type="button"
													aria-label="Pick color"
													className="absolute top-1/2 left-2 z-10 size-5 -translate-y-1/2 rounded border border-border"
													style={{ backgroundColor: field.value || "#3b82f6" }}
													onClick={() => colorInputRef.current?.click()}
												/>
												<input
													ref={colorInputRef}
													type="color"
													tabIndex={-1}
													className="pointer-events-none absolute top-full left-0 size-0 opacity-0"
													value={field.value || "#3b82f6"}
													onChange={field.onChange}
												/>
												<Input
													placeholder="#3b82f6"
													className="pl-9 font-mono"
													{...field}
													value={field.value || ""}
													onChange={(e) => {
														const value = e.target.value;
														if (value.startsWith("#") || value === "") {
															field.onChange(value);
														}
													}}
												/>
											</div>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<div className="flex items-center gap-2 text-xs text-muted-foreground">
							Preview
							<TagBadge
								name={form.watch("name") || "Tag name"}
								color={colorValue || "#3b82f6"}
							/>
						</div>
						{isError && (
							<p className="app-error">
								{error?.message}
								<BillingLink message={error?.message} />
							</p>
						)}
					</form>
				</Form>

				<DialogFooter>
					<Button
						variant="secondary"
						type="button"
						onClick={() => setIsOpen(false)}
					>
						Cancel
					</Button>
					<Button
						isLoading={form.formState.isSubmitting}
						form="hook-form-tag"
						type="submit"
					>
						{!tagId && <Plus />}
						{tagId ? "Save" : "Add tag"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
