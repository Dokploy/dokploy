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
import {
	type GiteaProviderResponse,
	getGiteaOAuthUrl,
} from "~/utils/gitea-utils";
import { useUrl } from "~/utils/hooks/use-url";
import { AdvancedSection, FormError } from "../advanced-section";

const Schema = z.object({
	name: z.string().min(1, {
		message: "Name is required",
	}),
	giteaUrl: z.string().min(1, {
		message: "Gitea URL is required",
	}),
	giteaInternalUrl: z
		.union([z.string().url(), z.literal("")])
		.optional()
		.transform((v) => (v === "" ? undefined : v)),
	clientId: z.string().min(1, {
		message: "Client ID is required",
	}),
	clientSecret: z.string().min(1, {
		message: "Client Secret is required",
	}),
	redirectUri: z.string().min(1, {
		message: "Redirect URI is required",
	}),
	organizationName: z.string().optional(),
});

type Schema = z.infer<typeof Schema>;

export const AddGiteaProviderForm = ({ onClose }: { onClose: () => void }) => {
	const baseUrl = useUrl();
	const utils = api.useUtils();

	const { mutateAsync, error } = api.gitea.create.useMutation();
	const webhookUrl = `${baseUrl}/api/providers/gitea/callback`;

	const form = useForm({
		defaultValues: {
			clientId: "",
			clientSecret: "",
			redirectUri: webhookUrl,
			name: "",
			giteaUrl: "https://gitea.com",
			giteaInternalUrl: "",
		},
		resolver: zodResolver(Schema),
	});

	const giteaUrl = form.watch("giteaUrl");

	const onSubmit = async (data: Schema) => {
		try {
			const result = (await mutateAsync({
				clientId: data.clientId,
				clientSecret: data.clientSecret,
				name: data.name,
				redirectUri: webhookUrl,
				giteaUrl: data.giteaUrl,
				giteaInternalUrl: data.giteaInternalUrl || undefined,
				organizationName: data.organizationName,
			})) as unknown as GiteaProviderResponse;

			if (!result || !result.giteaId) {
				toast.error("Failed to get Gitea ID from response");
				return;
			}

			window.open(getGiteaOAuthUrl(result.giteaId), "_blank");

			await utils.gitProvider.getAll.invalidate();
			toast.success("Gitea added");
			onClose();
		} catch (error: unknown) {
			if (error instanceof Error) {
				toast.error(`Error configuring Gitea: ${error.message}`);
			} else {
				toast.error("An unknown error occurred.");
			}
		}
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
				<p className="text-xs leading-relaxed text-muted-foreground">
					Create an OAuth2 application in{" "}
					<a
						href={`${giteaUrl}/user/settings/applications`}
						target="_blank"
						rel="noopener noreferrer"
						className="underline underline-offset-2 hover:text-foreground"
					>
						Gitea settings
					</a>{" "}
					with redirect URI{" "}
					<code className="break-all text-foreground">{webhookUrl}</code>.
				</p>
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
									<Input placeholder="https://gitea.com" {...field} />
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

				<FormError message={error?.message} />

				<DialogFooter>
					<Button variant="secondary" type="button" onClick={onClose}>
						<X />
						Cancel
					</Button>
					<Button type="submit" isLoading={form.formState.isSubmitting}>
						<Plus />
						Add Gitea
					</Button>
				</DialogFooter>
			</form>
		</Form>
	);
};
