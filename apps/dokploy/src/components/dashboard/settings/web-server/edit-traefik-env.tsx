import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AlertBlock } from "~/components/shared/alert-block";
import { CodeEditor } from "~/components/shared/code-editor";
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
import { useHealthCheckAfterMutation } from "~/hooks/use-health-check-after-mutation";
import { DEMO_EDITING_MESSAGE, DEMO_HIDDEN_MESSAGE } from "~/lib/demo";
import { api } from "~/utils/api";

const schema = z.object({
	env: z.string(),
});

type Schema = z.infer<typeof schema>;

interface Props {
	children?: React.ReactNode;
	serverId?: string;
}

export const EditTraefikEnv = ({ children, serverId }: Props) => {
	const [canEdit, setCanEdit] = useState(true);

	const { data: demo } = api.settings.demo.useQuery();
	const { data } = api.settings.readTraefikEnv.useQuery(
		{ serverId },
		{ enabled: demo === null },
	);

	const { mutateAsync, isPending, error, isError } =
		api.settings.writeTraefikEnv.useMutation();

	const {
		execute: executeWithHealthCheck,
		isExecuting: isHealthCheckExecuting,
	} = useHealthCheckAfterMutation({
		initialDelay: 5000,
		successMessage: "Traefik Env Updated",
	});

	const form = useForm<Schema>({
		defaultValues: {
			env: data || "",
		},
		disabled: canEdit,
		resolver: zodResolver(schema),
	});

	useEffect(() => {
		if (data) {
			form.reset({
				env: data || "",
			});
		}
	}, [form, form.reset, data]);

	const onSubmit = async (data: Schema) => {
		if (demo !== null) return;
		try {
			await executeWithHealthCheck(() =>
				mutateAsync({
					env: data.env,
					serverId,
				}),
			);
		} catch {
			toast.error("Error updating the Traefik env");
		}
	};

	// Add keyboard shortcut for Ctrl+S/Cmd+S
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (
				(e.ctrlKey || e.metaKey) &&
				e.code === "KeyS" &&
				!isPending &&
				!canEdit
			) {
				e.preventDefault();
				form.handleSubmit(onSubmit)();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [form, onSubmit, isPending, canEdit]);

	return (
		<Dialog>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent className="sm:max-w-4xl">
				<DialogHeader>
					<DialogTitle>Update Traefik Environment</DialogTitle>
					<DialogDescription>
						{demo
							? DEMO_EDITING_MESSAGE
							: "Update the Traefik environment variables"}
					</DialogDescription>
				</DialogHeader>
				{isError && <AlertBlock type="error">{error?.message}</AlertBlock>}

				{demo ? (
					<AlertBlock type="info">{DEMO_HIDDEN_MESSAGE}</AlertBlock>
				) : (
					demo === null && (
						<Form {...form}>
							<form
								id="hook-form-update-server-traefik-config"
								onSubmit={form.handleSubmit(onSubmit)}
								className="w-full space-y-4 relative overflow-auto"
							>
								<div className="flex flex-col">
									<FormField
										control={form.control}
										name="env"
										render={({ field }) => (
											<FormItem className="relative">
												<FormLabel>Env</FormLabel>
												<FormControl>
													<CodeEditor
														language="properties"
														wrapperClassName="h-140 font-mono"
														placeholder={`TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_ACME_EMAIL=test@localhost.com
TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_STORAGE=/etc/dokploy/traefik/dynamic/acme.json
TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_HTTP_CHALLENGE=true
TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_HTTP_CHALLENGE_PRETTY=true
TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_HTTP_CHALLENGE_ENTRYPOINT=web
TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_HTTP_CHALLENGE_DNS_CHALLENGE=true
TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_HTTP_CHALLENGE_DNS_PROVIDER=cloudflare
                                                    `}
														{...field}
													/>
												</FormControl>

												<pre>
													<FormMessage />
												</pre>
												<div className="flex justify-end absolute z-50 right-6 top-0">
													<Button
														className="shadow-xs"
														variant="secondary"
														type="button"
														onClick={async () => {
															setCanEdit(!canEdit);
														}}
													>
														{canEdit ? "Unlock" : "Lock"}
													</Button>
												</div>
											</FormItem>
										)}
									/>
								</div>
							</form>

							<DialogFooter>
								<Button
									isLoading={isPending || isHealthCheckExecuting}
									disabled={canEdit || isPending || isHealthCheckExecuting}
									form="hook-form-update-server-traefik-config"
									type="submit"
								>
									Update
								</Button>
							</DialogFooter>
						</Form>
					)
				)}
			</DialogContent>
		</Dialog>
	);
};
