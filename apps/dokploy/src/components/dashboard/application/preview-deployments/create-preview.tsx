import { VALID_BRANCH_REGEX } from "@dokploy/server/utils/git-branch-validation";
import { VALID_IMAGE_TAG_REGEX } from "@dokploy/server/utils/image-tag";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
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

const branchSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1, "Branch is required")
		.regex(VALID_BRANCH_REGEX, "Invalid branch name"),
});

const tagSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1, "Tag is required")
		.regex(VALID_IMAGE_TAG_REGEX, "Invalid image tag"),
});

type Schema = z.infer<typeof branchSchema>;

interface Props {
	applicationId: string;
	isDocker: boolean;
}

export const CreatePreview = ({ applicationId, isDocker }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const form = useForm<Schema>({
		defaultValues: { name: "" },
		resolver: zodResolver(isDocker ? tagSchema : branchSchema),
	});
	const utils = api.useUtils();
	const { mutateAsync, isPending } = api.previewDeployment.create.useMutation();

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button size="xs">
					<Plus className="size-3.5" />
					Create preview
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Create preview</DialogTitle>
					<DialogDescription>
						{isDocker
							? "Deploys a tag of the application's image to its own URL. If the tag already has a preview, it is updated."
							: "Deploys a branch to its own URL. If the branch already has a preview, it is updated."}
					</DialogDescription>
				</DialogHeader>
				<Form {...form}>
					<form
						id="create-preview"
						onSubmit={form.handleSubmit(async ({ name }) => {
							await mutateAsync({
								applicationId,
								...(isDocker ? { tag: name } : { branch: name }),
							})
								.then(async () => {
									toast.success("Preview deployment started");
									setIsOpen(false);
									form.reset();
									await utils.previewDeployment.all.invalidate({
										applicationId,
									});
								})
								.catch((error) => {
									toast.error(error.message);
								});
						})}
					>
						<FormField
							control={form.control}
							name="name"
							render={({ field }) => (
								<FormItem>
									<FormLabel>{isDocker ? "Tag" : "Branch"}</FormLabel>
									<FormControl>
										<Input
											placeholder={isDocker ? "pr-42" : "feature/login"}
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</form>
				</Form>
				<DialogFooter>
					<Button type="submit" form="create-preview" isLoading={isPending}>
						Create
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
