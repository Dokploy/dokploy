import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Pencil, PlugZap, Save, ShieldCheck, X } from "lucide-react";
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
import { getGiteaOAuthUrl } from "~/utils/gitea-utils";
import { AdvancedSection, FormError } from "../advanced-section";

const formSchema = z.object({
	name: z.string().min(1, "Name is required"),
	giteaUrl: z.string().min(1, "Gitea URL is required"),
	giteaInternalUrl: z
		.union([z.string().url(), z.literal("")])
		.optional()
		.transform((v) => (v === "" ? undefined : v)),
	clientId: z.string().min(1, "Client ID is required"),
	clientSecret: z.string().min(1, "Client Secret is required"),
});

interface Props {
	giteaId: string;
}

export const EditGiteaProvider = ({ giteaId }: Props) => {
	const navigate = useNavigate();
	const { connected, error } = useSearch({ strict: false });
	const [open, setOpen] = useState(false);
	const {
		data: gitea,
		isLoading,
		refetch,
	} = api.gitea.one.useQuery({ giteaId });
	const {
		mutateAsync,
		isPending: isUpdating,
		error: updateError,
	} = api.gitea.update.useMutation();
	const { mutateAsync: testConnection, isPending: isTesting } =
		api.gitea.testConnection.useMutation();
	const utils = api.useUtils();

	useEffect(() => {
		if (connected) {
			toast.success("Successfully connected to Gitea", {
				description: "Your Gitea provider has been authorized.",
				id: "gitea-connection-success",
			});
			refetch();
			navigate({
				to: "/settings/$section",
				params: { section: "git-providers" },
				search: {},
				replace: true,
			});
		}

		if (error) {
			toast.error("Gitea Connection Failed", {
				description: decodeURIComponent(error as string),
				id: "gitea-connection-error",
			});
			navigate({
				to: "/settings/$section",
				params: { section: "git-providers" },
				search: {},
				replace: true,
			});
		}
	}, [connected, error, navigate, refetch]);

	const form = useForm({
		resolver: zodResolver(formSchema),
		defaultValues: {
			name: "",
			giteaUrl: "https://gitea.com",
			giteaInternalUrl: "",
			clientId: "",
			clientSecret: "",
		},
	});

	useEffect(() => {
		if (gitea) {
			form.reset({
				name: gitea.gitProvider?.name || "",
				giteaUrl: gitea.giteaUrl || "https://gitea.com",
				giteaInternalUrl: gitea.giteaInternalUrl || "",
				clientId: gitea.clientId || "",
				clientSecret: gitea.clientSecret || "",
			});
		}
	}, [gitea, form]);

	const onSubmit = async (values: z.infer<typeof formSchema>) => {
		await mutateAsync({
			giteaId: giteaId,
			gitProviderId: gitea?.gitProvider?.gitProviderId || "",
			name: values.name,
			giteaUrl: values.giteaUrl,
			giteaInternalUrl: values.giteaInternalUrl ?? null,
			clientId: values.clientId,
			clientSecret: values.clientSecret,
		})
			.then(async () => {
				await utils.gitProvider.getAll.invalidate();
				toast.success("Gitea updated");
				await refetch();
				setOpen(false);
			})
			.catch(() => {
				toast.error("Error updating Gitea provider");
			});
	};

	const handleTestConnection = async () => {
		try {
			const result = await testConnection({ giteaId });
			toast.success("Gitea Connection Verified", {
				description: result,
			});
		} catch (error: any) {
			const authUrl = getGiteaOAuthUrl(giteaId);

			toast.error("Gitea Not Connected", {
				description:
					error.message || "Please complete the OAuth authorization process.",
				action: {
					label: "Authorize Now",
					onClick: () => window.open(authUrl, "_blank"),
				},
			});
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label="Edit"
					disabled={isLoading}
				>
					<Pencil className="size-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Edit Gitea</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-edit-gitea"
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
											<Input placeholder="my-gitea" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="giteaUrl"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Gitea URL</FormLabel>
										<FormControl>
											<Input
												placeholder="https://gitea.example.com"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="clientId"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Client ID</FormLabel>
										<FormControl>
											<Input placeholder="Client ID" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="clientSecret"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Client secret</FormLabel>
										<FormControl>
											<Input
												type="password"
												placeholder="Client secret"
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<AdvancedSection hint="Internal URL">
							<FormField
								control={form.control}
								name="giteaInternalUrl"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Internal URL</FormLabel>
										<FormControl>
											<Input
												placeholder="http://gitea:3000"
												{...field}
												value={field.value ?? ""}
											/>
										</FormControl>
										<p className="text-xs text-muted-foreground">
											When Gitea runs next to Dokploy, used for the OAuth token
											exchange
										</p>
										<FormMessage />
									</FormItem>
								)}
							/>
						</AdvancedSection>

						<FormError message={updateError?.message} />
					</form>
				</Form>

				<DialogFooter className="sm:justify-between">
					<div className="flex gap-2">
						<Button
							type="button"
							variant="secondary"
							onClick={handleTestConnection}
							isLoading={isTesting}
						>
							<PlugZap />
							Test connection
						</Button>
						<Button
							type="button"
							variant="ghost"
							onClick={() => window.open(getGiteaOAuthUrl(giteaId), "_blank")}
						>
							<ShieldCheck />
							Authorize
						</Button>
					</div>
					<div className="flex gap-2">
						<Button
							variant="secondary"
							type="button"
							onClick={() => setOpen(false)}
						>
							<X />
							Cancel
						</Button>
						<Button
							type="submit"
							form="hook-form-edit-gitea"
							isLoading={isUpdating}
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
