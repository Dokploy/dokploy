import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Pencil, PlugZap, Save, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { AdvancedSection, FormError } from "../advanced-section";

const Schema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	gitlabUrl: z.string().url({
		message: "Invalid Gitlab URL",
	}),
	gitlabInternalUrl: z
		.union([z.string().url(), z.literal("")])
		.optional()
		.transform((v) => (v === "" ? undefined : v)),
	groupName: z.string().optional(),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	gitlabId: string;
}

export const EditGitlabProvider = ({ gitlabId }: Props) => {
	const { data: gitlab, refetch } = api.gitlab.one.useQuery(
		{
			gitlabId,
		},
		{
			enabled: !!gitlabId,
		},
	);
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const { mutateAsync, error } = api.gitlab.update.useMutation();
	const { mutateAsync: testConnection, isPending } =
		api.gitlab.testConnection.useMutation();
	const form = useForm({
		defaultValues: {
			groupName: "",
			name: "",
			gitlabUrl: "https://gitlab.com",
			gitlabInternalUrl: "",
		},
		resolver: zodResolver(Schema),
	});

	const groupName = form.watch("groupName");

	useEffect(() => {
		form.reset({
			groupName: gitlab?.groupName || "",
			name: gitlab?.gitProvider.name || "",
			gitlabUrl: gitlab?.gitlabUrl || "",
			gitlabInternalUrl: gitlab?.gitlabInternalUrl || "",
		});
	}, [form, isOpen]);

	const onSubmit = async (data: Schema) => {
		await mutateAsync({
			gitlabId,
			gitProviderId: gitlab?.gitProviderId || "",
			groupName: data.groupName || "",
			name: data.name || "",
			gitlabUrl: data.gitlabUrl || "",
			gitlabInternalUrl: data.gitlabInternalUrl ?? null,
		})
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("GitLab updated");
				setIsOpen(false);
				refetch();
			})
			.catch(() => {
				toast.error("Error updating GitLab");
			});
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label="Edit"
				>
					<Pencil className="size-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Edit GitLab</DialogTitle>
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form-edit-gitlab"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="my-gitlab" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="gitlabUrl"
								render={({ field }) => (
									<FormItem>
										<FormLabel>GitLab URL</FormLabel>
										<FormControl>
											<Input placeholder="https://gitlab.com" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<AdvancedSection hint="Groups, internal URL">
							<FormField
								control={form.control}
								name="groupName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Groups</FormLabel>
										<FormControl>
											<Input placeholder="my-org, my-other-org" {...field} />
										</FormControl>
										<p className="text-xs text-muted-foreground">
											Comma-separated group slugs for organization access
										</p>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="gitlabInternalUrl"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Internal URL</FormLabel>
										<FormControl>
											<Input
												placeholder="http://gitlab:80"
												{...field}
												value={field.value ?? ""}
											/>
										</FormControl>
										<p className="text-xs text-muted-foreground">
											When GitLab runs next to Dokploy, used for the OAuth token
											exchange
										</p>
										<FormMessage />
									</FormItem>
								)}
							/>
						</AdvancedSection>

						<FormError message={error?.message} />
					</form>
				</Form>

				<DialogFooter className="sm:justify-between">
					<Button
						type="button"
						variant="secondary"
						isLoading={isPending}
						onClick={async () => {
							await testConnection({
								gitlabId,
								groupName: groupName || "",
							})
								.then(async (message) => {
									toast.info(`Message: ${message}`);
								})
								.catch((error) => {
									toast.error(`Error: ${error.message}`);
								});
						}}
					>
						<PlugZap />
						Test connection
					</Button>
					<div className="flex gap-2">
						<Button
							variant="secondary"
							type="button"
							onClick={() => setIsOpen(false)}
						>
							<X />
							Cancel
						</Button>
						<Button
							type="submit"
							form="hook-form-edit-gitlab"
							isLoading={form.formState.isSubmitting}
						>
							<Save />
							Save
						</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
