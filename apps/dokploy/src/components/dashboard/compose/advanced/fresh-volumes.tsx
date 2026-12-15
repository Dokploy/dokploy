import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import copy from "copy-to-clipboard";
import { AlertTriangle, Copy } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AlertBlock } from "~/components/shared/alert-block";
import { Badge } from "~/components/ui/badge";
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
	FormLabel,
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
				<div className="flex items-center justify-between gap-4 rounded-lg border border-red-500/25 px-4 py-3">
					<div className="flex min-w-0 flex-col gap-0.5">
						<span className="text-sm font-medium">
							Deploy with fresh volumes
						</span>
						<span className="text-xs text-v2-muted">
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
								className="shrink-0 border-red-500/40 text-red-500 hover:bg-red-500/10 hover:text-red-500"
							>
								Fresh deploy
							</Button>
						</DialogTrigger>
						<DialogContent className="sm:max-w-lg">
							<DialogHeader>
								<DialogTitle className="flex items-center gap-2">
									<AlertTriangle className="h-5 w-5 text-destructive" />
									Are you absolutely sure?
								</DialogTitle>
								<DialogDescription asChild>
									<div className="space-y-2">
										<p>This action will:</p>
										<ul className="list-disc list-inside space-y-1">
											<li>Stop the current compose</li>
											<li>Delete all volumes and their data</li>
											<li>Redeploy the compose with empty volumes</li>
										</ul>
										<p className="font-medium text-destructive mt-4">
											This action cannot be undone.
										</p>
									</div>
								</DialogDescription>
							</DialogHeader>
							<Form {...form}>
								<form
									onSubmit={form.handleSubmit(onSubmit)}
									id="hook-form-fresh-volumes"
									className="grid w-full gap-4"
								>
									<FormField
										control={form.control}
										name="confirmName"
										render={({ field }) => (
											<FormItem>
												<FormLabel className="flex items-center gap-2">
													<span>
														To confirm, type{" "}
														<Badge
															className="p-2 rounded-md ml-1 mr-1 hover:border-primary hover:text-primary-foreground hover:bg-primary hover:cursor-pointer"
															variant="outline"
															onClick={() => {
																if (data?.name && data?.appName) {
																	copy(expectedName);
																	toast.success(
																		"Copied to clipboard. Be careful!",
																	);
																}
															}}
														>
															{expectedName}&nbsp;
															<Copy className="h-4 w-4 ml-1 text-muted-foreground" />
														</Badge>{" "}
														in the box below:
													</span>
												</FormLabel>
												<FormControl>
													<Input
														placeholder="Enter compose name to confirm"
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
								<AlertBlock type="warning" className="w-full">
									Cannot deploy with fresh volumes while a deployment is
									running. Please wait for it to finish and then try again.
								</AlertBlock>
							)}
							<DialogFooter>
								<Button variant="secondary" onClick={() => setIsOpen(false)}>
									Cancel
								</Button>
								<Button
									isLoading={isPending}
									disabled={isRunning}
									form="hook-form-fresh-volumes"
									type="submit"
									variant="destructive"
								>
									Wipe volumes and deploy
								</Button>
							</DialogFooter>
						</DialogContent>
					</Dialog>
				</div>
			</CardContent>
		</Card>
	);
};
