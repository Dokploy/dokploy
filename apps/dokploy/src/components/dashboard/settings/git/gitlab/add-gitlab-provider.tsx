import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus, X } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import { DialogFooter } from "~/components/ui/dialog";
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
import { useUrl } from "~/utils/hooks/use-url";
import { AdvancedSection, FormError } from "../advanced-section";

const Schema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	gitlabUrl: z.string().min(1, {
		message: "GitLab URL is required",
	}),
	gitlabInternalUrl: z
		.union([z.string().url(), z.literal("")])
		.optional()
		.transform((v) => (v === "" ? undefined : v)),
	applicationId: z.string().min(1, {
		message: "Application ID is required",
	}),
	applicationSecret: z.string().min(1, {
		message: "Application Secret is required",
	}),

	redirectUri: z.string().min(1, {
		message: "Redirect URI is required",
	}),
	groupName: z.string().optional(),
});

type Schema = z.infer<typeof Schema>;

export const AddGitlabProviderForm = ({ onClose }: { onClose: () => void }) => {
	const utils = api.useUtils();
	const url = useUrl();
	const { data: auth } = api.user.get.useQuery();
	const { mutateAsync, error } = api.gitlab.create.useMutation();
	const webhookUrl = `${url}/api/providers/gitlab/callback`;

	const form = useForm({
		defaultValues: {
			applicationId: "",
			applicationSecret: "",
			groupName: "",
			redirectUri: webhookUrl,
			name: "",
			gitlabUrl: "https://gitlab.com",
			gitlabInternalUrl: "",
		},
		resolver: zodResolver(Schema),
	});

	const gitlabUrl = form.watch("gitlabUrl");

	const onSubmit = async (data: Schema) => {
		await mutateAsync({
			applicationId: data.applicationId || "",
			secret: data.applicationSecret || "",
			groupName: data.groupName || "",
			authId: auth?.id || "",
			name: data.name || "",
			redirectUri: webhookUrl,
			gitlabUrl: data.gitlabUrl || "https://gitlab.com",
			gitlabInternalUrl: data.gitlabInternalUrl || undefined,
		})
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("GitLab added");
				onClose();
			})
			.catch(() => {
				toast.error("Error configuring GitLab");
			});
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
				<p className="text-xs leading-relaxed text-muted-foreground">
					Create an application in{" "}
					<a
						href={`${gitlabUrl}/-/profile/applications`}
						target="_blank"
						rel="noopener noreferrer"
						className="underline underline-offset-2 hover:text-foreground"
					>
						GitLab settings
					</a>{" "}
					with redirect URI{" "}
					<code className="break-all text-foreground">{webhookUrl}</code> and
					scopes api, read_user, read_repository.
				</p>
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
					<FormField
						control={form.control}
						name="applicationId"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Application ID</FormLabel>
								<FormControl>
									<Input placeholder="Application ID" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="applicationSecret"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Secret</FormLabel>
								<FormControl>
									<Input type="password" placeholder="Secret" {...field} />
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

				<DialogFooter>
					<Button variant="secondary" type="button" onClick={onClose}>
						<X />
						Cancel
					</Button>
					<Button type="submit" isLoading={form.formState.isSubmitting}>
						<Plus />
						Add GitLab
					</Button>
				</DialogFooter>
			</form>
		</Form>
	);
};
