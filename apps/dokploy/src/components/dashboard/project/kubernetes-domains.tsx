import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUpRight, GlobeIcon, Pencil, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { SwitchRow } from "~/components/shared/switch-row";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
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
import { api, type RouterOutputs } from "~/utils/api";

type Domain = RouterOutputs["kubernetes"]["one"]["domains"][number];

const schema = z.object({
	host: z.string().trim().min(1, "Host is required"),
	path: z.string().startsWith("/", "Path must start with /"),
	port: z.coerce.number<number>().int().min(1).max(65535),
	https: z.boolean(),
});

export const KubernetesDomains = ({
	kubernetesId,
}: {
	kubernetesId: string;
}) => {
	const utils = api.useUtils();
	const { data } = api.kubernetes.one.useQuery({ kubernetesId });
	const { data: permissions } = api.user.getPermissions.useQuery();
	const domains = data?.domains ?? [];
	const { data: address, isPending } = api.kubernetes.address.useQuery(
		{ kubernetesId },
		{ enabled: domains.length > 0, refetchInterval: 5000 },
	);
	const remove = api.kubernetes.removeDomain.useMutation();

	const addDomain = permissions?.domain.create && (
		<HandleDomain kubernetesId={kubernetesId}>
			<Button size="xs">
				<Plus className="size-3.5" />
				Add domain
			</Button>
		</HandleDomain>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between space-y-0">
				<CardTitle>Domains</CardTitle>
				{domains.length > 0 && addDomain}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{!data ? (
					<ListLoader rows={2} />
				) : domains.length === 0 ? (
					<EmptyState
						icon={GlobeIcon}
						title="No domains yet"
						description="Add a domain to reach this service through the ingress controller of the cluster."
						action={addDomain}
					/>
				) : (
					<>
						<RowList>
							{domains.map((domain) => {
								const url = `${domain.https ? "https" : "http"}://${domain.host}${domain.path}`;
								return (
									<Row
										key={domain.kubernetesDomainId}
										title={
											<a
												href={url}
												target="_blank"
												rel="noreferrer"
												className="flex min-w-0 items-center gap-1 hover:underline"
											>
												<span className="truncate">{url}</span>
												<ArrowUpRight className="size-3.5 shrink-0" />
											</a>
										}
										meta={`Port ${domain.port}`}
										actions={
											<>
												{permissions?.domain.create && (
													<HandleDomain
														kubernetesId={kubernetesId}
														domain={domain}
													>
														<Button
															variant="ghost"
															size="icon-sm"
															className="text-muted-foreground"
															aria-label="Edit"
														>
															<Pencil className="size-3.5" />
														</Button>
													</HandleDomain>
												)}
												{permissions?.domain.delete && (
													<DialogAction
														title="Remove domain"
														description={`${domain.host} will stop reaching this service.`}
														type="destructive"
														onClick={async () => {
															await remove
																.mutateAsync({
																	kubernetesId,
																	kubernetesDomainId: domain.kubernetesDomainId,
																})
																.then(() => {
																	toast.success("Domain removed");
																	utils.kubernetes.one.invalidate();
																	utils.environment.one.invalidate();
																})
																.catch((error) => toast.error(error.message));
														}}
													>
														<Button
															variant="ghost"
															size="icon-sm"
															className="text-muted-foreground hover:text-destructive"
															aria-label="Remove"
														>
															<Trash2 className="size-3.5" />
														</Button>
													</DialogAction>
												)}
											</>
										}
									/>
								);
							})}
						</RowList>
						{!isPending && (
							<p className="text-xs text-muted-foreground">
								{address ? (
									<>
										Point your DNS to{" "}
										<span className="font-mono text-foreground">{address}</span>
									</>
								) : (
									"No ingress controller has picked up these domains yet. Check that the cluster has one and that its ingress class is right in Settings → Kubernetes."
								)}
							</p>
						)}
					</>
				)}
			</CardContent>
		</Card>
	);
};

const HandleDomain = ({
	kubernetesId,
	domain,
	children,
}: {
	kubernetesId: string;
	domain?: Domain;
	children: ReactNode;
}) => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const save = api.kubernetes.saveDomain.useMutation();
	const form = useForm<z.infer<typeof schema>>({
		values: {
			host: domain?.host ?? "",
			path: domain?.path ?? "/",
			port: domain?.port ?? 3000,
			https: domain?.https ?? false,
		},
		resolver: zodResolver(schema),
	});

	const onSubmit = async (values: z.infer<typeof schema>) => {
		await save
			.mutateAsync({
				kubernetesId,
				kubernetesDomainId: domain?.kubernetesDomainId,
				...values,
			})
			.then(() => {
				toast.success("Domain saved");
				utils.kubernetes.one.invalidate();
				utils.environment.one.invalidate();
				form.reset();
				setIsOpen(false);
			})
			.catch(() => {});
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>{domain ? "Edit domain" : "Add domain"}</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="kubernetes-domain"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-4"
					>
						<FormField
							control={form.control}
							name="host"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Host</FormLabel>
									<FormControl>
										<Input placeholder="app.example.com" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<div className="grid grid-cols-2 gap-4">
							<FormField
								control={form.control}
								name="path"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Path</FormLabel>
										<FormControl>
											<Input {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="port"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Container port</FormLabel>
										<FormControl>
											<Input type="number" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<FormField
							control={form.control}
							name="https"
							render={({ field }) => (
								<SwitchRow
									label="HTTPS"
									description="Uses the cluster issuer, or the ingress controller's own certificate."
									checked={field.value}
									onCheckedChange={field.onChange}
									className="rounded-lg border"
								/>
							)}
						/>
						{save.error && <p className="app-error">{save.error.message}</p>}
					</form>
				</Form>
				<DialogFooter>
					<Button
						type="button"
						variant="secondary"
						onClick={() => setIsOpen(false)}
					>
						Cancel
					</Button>
					<Button
						type="submit"
						form="kubernetes-domain"
						isLoading={save.isPending}
					>
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
