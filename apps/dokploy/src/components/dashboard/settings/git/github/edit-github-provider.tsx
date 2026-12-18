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
import { FormError } from "../advanced-section";

const Schema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	appName: z.string().min(1, {
		message: "App Name is required",
	}),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	githubId: string;
}

export const EditGithubProvider = ({ githubId }: Props) => {
	const { data: github } = api.github.one.useQuery(
		{
			githubId,
		},
		{
			enabled: !!githubId,
		},
	);
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const { mutateAsync, error } = api.github.update.useMutation();
	const { mutateAsync: testConnection, isPending } =
		api.github.testConnection.useMutation();
	const form = useForm<Schema>({
		defaultValues: {
			name: "",
			appName: "",
		},
		resolver: zodResolver(Schema),
	});

	useEffect(() => {
		form.reset({
			name: github?.gitProvider.name || "",
			appName: github?.githubAppName || "",
		});
	}, [form, isOpen]);

	const onSubmit = async (data: Schema) => {
		await mutateAsync({
			githubId,
			name: data.name || "",
			gitProviderId: github?.gitProviderId || "",
			githubAppName: data.appName || "",
		})
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("GitHub updated");
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error updating GitHub");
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
					<DialogTitle>Edit GitHub</DialogTitle>
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form-edit-github"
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
											<Input placeholder="my-github" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="appName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>App name</FormLabel>
										<FormControl>
											<Input placeholder="my-app" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<p className="text-xs text-muted-foreground">
							GitHub URL: {github?.githubUrl ?? "-"} (fixed when the app was
							created)
						</p>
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
								githubId,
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
							form="hook-form-edit-github"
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
