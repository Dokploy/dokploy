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
	username: z.string().min(1, {
		message: "Username is required",
	}),
	email: z.string().email().optional(),
	workspaceName: z.string().optional(),
	apiToken: z.string().optional(),
	appPassword: z.string().optional(),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	bitbucketId: string;
}

export const EditBitbucketProvider = ({ bitbucketId }: Props) => {
	const { data: bitbucket } = api.bitbucket.one.useQuery(
		{
			bitbucketId,
		},
		{
			enabled: !!bitbucketId,
		},
	);

	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const { mutateAsync, error } = api.bitbucket.update.useMutation();
	const { mutateAsync: testConnection, isPending } =
		api.bitbucket.testConnection.useMutation();
	const form = useForm<Schema>({
		defaultValues: {
			username: "",
			email: "",
			workspaceName: "",
			apiToken: "",
			appPassword: "",
		},
		resolver: zodResolver(Schema),
	});

	useEffect(() => {
		form.reset({
			username: bitbucket?.bitbucketUsername || "",
			email: bitbucket?.bitbucketEmail || "",
			workspaceName: bitbucket?.bitbucketWorkspaceName || "",
			name: bitbucket?.gitProvider.name || "",
			apiToken: bitbucket?.apiToken || "",
			appPassword: bitbucket?.appPassword || "",
		});
	}, [form, isOpen, bitbucket]);

	const onSubmit = async (data: Schema) => {
		await mutateAsync({
			bitbucketId,
			gitProviderId: bitbucket?.gitProviderId || "",
			bitbucketUsername: data.username,
			bitbucketEmail: data.email || "",
			bitbucketWorkspaceName: data.workspaceName || "",
			name: data.name || "",
			apiToken: data.apiToken || "",
			appPassword: data.appPassword || "",
		})
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("Bitbucket updated");
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error updating Bitbucket");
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
					<DialogTitle>Edit Bitbucket</DialogTitle>
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form-edit-bitbucket"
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
											<Input
												type="email"
												placeholder="you@example.com"
												{...field}
											/>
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
											<Input
												type="password"
												placeholder="API token"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<AdvancedSection hint="Workspace, app password">
							<FormField
								control={form.control}
								name="workspaceName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Workspace</FormLabel>
										<FormControl>
											<Input
												placeholder="For organization accounts"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="appPassword"
								render={({ field }) => (
									<FormItem>
										<FormLabel>App password</FormLabel>
										<FormControl>
											<Input
												type="password"
												placeholder="Legacy app password"
												{...field}
											/>
										</FormControl>
										<p className="text-xs text-yellow-600 dark:text-yellow-500">
											App passwords stop working on June 9, 2026. Use an API
											token.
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
							const values = form.getValues();
							await testConnection({
								bitbucketId,
								bitbucketUsername: values.username,
								bitbucketEmail: values.email,
								workspaceName: values.workspaceName,
								apiToken: values.apiToken,
								appPassword: values.appPassword,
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
							form="hook-form-edit-bitbucket"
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
