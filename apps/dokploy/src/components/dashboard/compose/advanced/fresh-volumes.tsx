import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import copy from "copy-to-clipboard";
import { Rocket, X } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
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
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

const freshVolumesSchema = z.object({
	confirmName: z.string().min(1, {
		message: "Compose name is required",
	}),
});

type FreshVolumesForm = z.infer<typeof freshVolumesSchema>;

interface Props {
	composeId: string;
}

export const FreshVolumes = ({ composeId }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canDeploy = permissions?.deployment.create ?? false;
	const { data, refetch } = api.compose.one.useQuery(
		{ composeId },
		{ enabled: !!composeId },
	);
	const { mutateAsync: deploy, isPending } = api.compose.deploy.useMutation();

	const form = useForm<FreshVolumesForm>({
		defaultValues: { confirmName: "" },
		resolver: zodResolver(freshVolumesSchema),
	});

	const expectedName = `${data?.name}/${data?.appName}`;
	const isRunning = data?.composeStatus === "running";

	const onSubmit = async (formData: FreshVolumesForm) => {
		if (formData.confirmName !== expectedName) {
			form.setError("confirmName", {
				message: `Compose name must match "${expectedName}"`,
			});
			return;
		}
		await deploy({ composeId, freshVolumes: true })
			.then(() => {
				toast.success("Compose deployed with fresh volumes");
				setIsOpen(false);
				form.reset();
				refetch();
			})
			.catch(() => {
				toast.error("Error deploying compose");
			});
	};

	if (!canDeploy || data?.composeType !== "docker-compose") return null;

	return (
		<Card>
			<CardHeader>
				<CardTitle>Danger zone</CardTitle>
			</CardHeader>
			<CardContent>
				<div className="flex items-center justify-between gap-4 rounded-lg border border-destructive/25 px-4 py-3">
					<div className="flex min-w-0 flex-col gap-0.5">
						<span className="text-sm font-medium">
							Deploy with fresh volumes
						</span>
						<span className="text-xs text-muted-foreground">
							Wipes every volume of this compose and redeploys from a clean
							state.
						</span>
					</div>
					<Dialog
						open={isOpen}
						onOpenChange={(open) => {
							setIsOpen(open);
							if (!open) form.reset();
						}}
					>
						<DialogTrigger asChild>
							<Button
								size="xs"
								variant="outline"
								isLoading={isPending}
								className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
							>
								<Rocket />
								Fresh deploy
							</Button>
						</DialogTrigger>
						<DialogContent className="sm:max-w-lg">
							<DialogHeader>
								<DialogTitle>Deploy with fresh volumes?</DialogTitle>
								<DialogDescription>
									Stops the compose, deletes all its volumes and data and
									redeploys it. This cannot be undone.
								</DialogDescription>
							</DialogHeader>
							<Form {...form}>
								<form
									onSubmit={form.handleSubmit(onSubmit)}
									id="hook-form-fresh-volumes"
									className="grid w-full min-w-0 gap-4"
								>
									<FormField
										control={form.control}
										name="confirmName"
										render={({ field }) => (
											<FormItem className="min-w-0">
												<p className="text-sm text-muted-foreground">
													Type{" "}
													<button
														type="button"
														className="break-all text-left font-mono text-foreground hover:underline"
														onClick={() => {
															copy(expectedName);
															toast.success("Copied to clipboard");
														}}
													>
														{expectedName}
													</button>{" "}
													to confirm
												</p>
												<FormControl>
													<Input
														aria-label="Confirm compose name"
														autoComplete="off"
														{...field}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								</form>
							</Form>
							{isRunning && (
								<p className="text-xs text-yellow-600 dark:text-yellow-500">
									A deployment is running. Wait for it to finish.
								</p>
							)}
							<DialogFooter>
								<Button variant="secondary" onClick={() => setIsOpen(false)}>
									<X />
									Cancel
								</Button>
								<Button
									isLoading={isPending}
									disabled={isRunning}
									form="hook-form-fresh-volumes"
									type="submit"
									variant="destructive"
								>
									<Rocket />
									Fresh deploy
								</Button>
							</DialogFooter>
						</DialogContent>
					</Dialog>
				</div>
			</CardContent>
		</Card>
	);
};
