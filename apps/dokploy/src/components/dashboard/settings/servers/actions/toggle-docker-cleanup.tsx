import type {
	DockerCleanupConfig,
	DockerCleanupScope,
} from "@dokploy/server/db/schema/shared";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { HelpCircle, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ScheduleFormField } from "~/components/dashboard/application/schedules/handle-schedules";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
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
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { api } from "~/utils/api";

const scopeOptions: {
	value: DockerCleanupScope;
	label: string;
	description: string;
}[] = [
	{
		value: "containers",
		label: "Stopped containers",
		description: "docker container prune",
	},
	{
		value: "images",
		label: "Unused images",
		description: "docker image prune --all",
	},
	{
		value: "buildCache",
		label: "Build cache",
		description: "docker builder prune --all",
	},
	{
		value: "networks",
		label: "Unused networks",
		description: "docker network prune",
	},
	{
		value: "volumes",
		label: "Unused anonymous volumes",
		description:
			"docker volume prune. Named volumes are never removed by the scheduled cleanup.",
	},
];

const formSchema = z.object({
	cron: z.string().trim().min(1, "Cron expression is required"),
	scope: z
		.array(
			z.enum(["containers", "images", "buildCache", "networks", "volumes"]),
		)
		.min(1, "Select at least one resource to clean up"),
	diskThreshold: z
		.string()
		.trim()
		.refine(
			(value) =>
				value === "" ||
				(/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 99),
			"Enter a percentage between 1 and 99, or leave empty",
		),
});

type FormValues = z.infer<typeof formSchema>;

const toFormValues = (config: DockerCleanupConfig): FormValues => ({
	cron: config.cron,
	scope: config.scope,
	diskThreshold:
		config.diskThreshold === null ? "" : String(config.diskThreshold),
});

const describeConfig = (config: DockerCleanupConfig) =>
	config.diskThreshold === null
		? `Runs on "${config.cron}"`
		: `Checks on "${config.cron}", prunes at ≥${config.diskThreshold}% disk`;

interface Props {
	serverId?: string;
}

export const ToggleDockerCleanup = ({ serverId }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const { data, refetch } = api.settings.getWebServerSettings.useQuery(
		undefined,
		{
			enabled: !serverId,
		},
	);

	const { data: server, refetch: refetchServer } = api.server.one.useQuery(
		{
			serverId: serverId || "",
		},
		{
			enabled: !!serverId,
		},
	);

	const source = serverId ? server : data;
	const enabled = !!source?.enableDockerCleanup;
	const config = source?.dockerCleanupConfig;

	const { mutateAsync, isPending } =
		api.settings.updateDockerCleanup.useMutation();

	const form = useForm<FormValues>({
		resolver: standardSchemaResolver(formSchema),
		defaultValues: { cron: "", scope: [], diskThreshold: "" },
	});

	useEffect(() => {
		if (config && isOpen) {
			form.reset(toFormValues(config));
		}
	}, [config, isOpen, form]);

	const save = async (
		enableDockerCleanup: boolean,
		dockerCleanupConfig?: DockerCleanupConfig,
	) => {
		await mutateAsync({
			enableDockerCleanup,
			...(dockerCleanupConfig && { dockerCleanupConfig }),
			...(serverId && { serverId }),
		});
		if (serverId) {
			await refetchServer();
		} else {
			await refetch();
		}
	};

	const handleToggle = async (checked: boolean) => {
		try {
			await save(checked);
			toast.success("Docker Cleanup updated");
		} catch {
			toast.error("Docker Cleanup Error");
		}
	};

	const onSubmit = async (values: FormValues) => {
		try {
			await save(enabled, {
				cron: values.cron,
				scope: values.scope,
				diskThreshold:
					values.diskThreshold === "" ? null : Number(values.diskThreshold),
			});
			toast.success("Docker Cleanup settings saved");
			setIsOpen(false);
		} catch (error) {
			toast.error("Error saving Docker Cleanup settings", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	};

	return (
		<div className="flex items-center gap-4">
			<Switch checked={enabled} onCheckedChange={handleToggle} />
			<div className="flex flex-col gap-0.5">
				<TooltipProvider delayDuration={0}>
					<Tooltip>
						<TooltipTrigger asChild>
							<Label className="text-primary flex items-center gap-1.5 cursor-pointer">
								Docker Cleanup
								<HelpCircle className="size-4 text-muted-foreground" />
							</Label>
						</TooltipTrigger>
						<TooltipContent
							side="top"
							className="max-w-sm flex-col items-start"
						>
							<p>
								Prunes the selected Docker resources on a schedule. With a disk
								threshold set, each run only prunes when the root disk usage is
								at or above it. This may remove images built for Compose
								services that run on-demand (backup runners, cron jobs, one-off
								tasks).
							</p>
							<p>
								For custom cleanup strategies, use{" "}
								<a
									href="https://docs.dokploy.com/docs/core/schedule-jobs#example-1-automatic-docker-cleanup"
									target="_blank"
									rel="noopener noreferrer"
									className="underline text-primary"
								>
									Schedule Jobs
								</a>{" "}
								on your web server or remote servers.
							</p>
						</TooltipContent>
					</Tooltip>
				</TooltipProvider>
				{config && enabled && (
					<span className="text-xs text-muted-foreground">
						{describeConfig(config)}
					</span>
				)}
			</div>
			<Dialog open={isOpen} onOpenChange={setIsOpen}>
				<DialogTrigger asChild>
					<Button
						variant="ghost"
						size="icon"
						className="size-8"
						aria-label="Configure Docker Cleanup"
						disabled={!config}
					>
						<Settings2 className="size-4" />
					</Button>
				</DialogTrigger>
				<DialogContent className="sm:max-w-lg">
					<DialogHeader>
						<DialogTitle>Docker Cleanup</DialogTitle>
						<DialogDescription>
							Choose when the cleanup runs and which resources it prunes.
						</DialogDescription>
					</DialogHeader>
					<Form {...form}>
						<form
							id="docker-cleanup-form"
							onSubmit={form.handleSubmit(onSubmit)}
							className="flex flex-col gap-5"
						>
							<ScheduleFormField name="cron" formControl={form.control} />
							<FormField
								control={form.control}
								name="scope"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Resources to clean up</FormLabel>
										<div className="flex flex-col gap-3">
											{scopeOptions.map((option) => (
												<div
													key={option.value}
													className="flex items-start gap-3"
												>
													<FormControl>
														<Checkbox
															id={`docker-cleanup-${option.value}`}
															checked={field.value.includes(option.value)}
															onCheckedChange={(checked) =>
																field.onChange(
																	checked
																		? [...field.value, option.value]
																		: field.value.filter(
																				(value) => value !== option.value,
																			),
																)
															}
														/>
													</FormControl>
													<div className="flex flex-col gap-0.5 leading-none">
														<Label
															htmlFor={`docker-cleanup-${option.value}`}
															className="font-normal cursor-pointer"
														>
															{option.label}
														</Label>
														<span className="text-xs text-muted-foreground">
															{option.description}
														</span>
													</div>
												</div>
											))}
										</div>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="diskThreshold"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Disk usage threshold (%)</FormLabel>
										<FormControl>
											<Input
												type="number"
												min={1}
												max={99}
												placeholder="Always run"
												{...field}
											/>
										</FormControl>
										<FormDescription>
											Optional. When set, a run only prunes if the root disk is
											at least this full. Pair it with a frequent schedule (e.g.
											every 15 minutes) to clean up as soon as the disk fills.
										</FormDescription>
										<FormMessage />
									</FormItem>
								)}
							/>
						</form>
					</Form>
					<DialogFooter>
						<Button
							type="submit"
							form="docker-cleanup-form"
							isLoading={isPending}
						>
							Save
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
};
