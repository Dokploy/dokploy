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
import { AdvancedSection, FormError } from "../advanced-section";

const Schema = z.object({
	name: z.string().min(1, { message: "Name is required" }),
	username: z.string().min(1, { message: "Username is required" }),
	email: z.string().email().optional(),
	apiToken: z.string().min(1, { message: "API Token is required" }),
	workspaceName: z.string().optional(),
});

type Schema = z.infer<typeof Schema>;

export const AddBitbucketProviderForm = ({
	onClose,
}: {
	onClose: () => void;
}) => {
	const utils = api.useUtils();
	const { mutateAsync, error } = api.bitbucket.create.useMutation();
	const { data: auth } = api.user.get.useQuery();
	const form = useForm<Schema>({
		defaultValues: {
			name: "",
			username: "",
			email: "",
			apiToken: "",
			workspaceName: "",
		},
		resolver: zodResolver(Schema),
	});

	const onSubmit = async (data: Schema) => {
		await mutateAsync({
			bitbucketUsername: data.username,
			apiToken: data.apiToken,
			bitbucketWorkspaceName: data.workspaceName || "",
			authId: auth?.id || "",
			name: data.name || "",
			bitbucketEmail: data.email || "",
		})
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("Bitbucket added");
				onClose();
			})
			.catch(() => {
				toast.error("Error configuring Bitbucket");
			});
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
				<p className="text-xs leading-relaxed text-muted-foreground">
					Create an{" "}
					<a
						href="https://id.atlassian.com/manage-profile/security/api-tokens"
						target="_blank"
						rel="noopener noreferrer"
						className="underline underline-offset-2 hover:text-foreground"
					>
						API token with scopes
					</a>{" "}
					for Bitbucket: read:repository, read:pullrequest, read:webhook,
					read:workspace and write:webhook.
				</p>
				<div className="grid gap-4 sm:grid-cols-2">
					<FormField
						control={form.control}
						name="name"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Name</FormLabel>
								<FormControl>
									<Input placeholder="my-bitbucket" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="username"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Username</FormLabel>
								<FormControl>
									<Input placeholder="Bitbucket username" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="email"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Email</FormLabel>
								<FormControl>
									<Input placeholder="you@example.com" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="apiToken"
						render={({ field }) => (
							<FormItem>
								<FormLabel>API token</FormLabel>
								<FormControl>
									<Input type="password" placeholder="API token" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>

				<AdvancedSection hint="Workspace">
					<FormField
						control={form.control}
						name="workspaceName"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Workspace</FormLabel>
								<FormControl>
									<Input placeholder="For organization accounts" {...field} />
								</FormControl>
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
						Add Bitbucket
					</Button>
				</DialogFooter>
			</form>
		</Form>
	);
};
