import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

const thresholdFields = [
	{ name: "cpu", label: "CPU (%)" },
	{ name: "memory", label: "Memory (%)" },
	{ name: "disk", label: "Disk (%)" },
	{ name: "windowMinutes", label: "Window (min)" },
] as const;

const percent = z.number().min(0).max(100);
const schema = z.object({
	token: z.string().min(1),
	thresholds: z.object({
		cpu: percent,
		memory: percent,
		disk: percent,
		windowMinutes: z.number().int().min(1).max(30),
	}),
});

type FormValues = z.infer<typeof schema>;

interface Props {
	serverId?: string;
}

export const AgentSettings = ({ serverId }: Props) => {
	const [open, setOpen] = useState(false);
	const utils = api.useUtils();
	const remoteSettings = api.server.getAgentSettings.useQuery(
		{ serverId: serverId ?? "" },
		{ enabled: open && !!serverId },
	);
	const localSettings = api.admin.getAgentSettings.useQuery(undefined, {
		enabled: open && !serverId,
	});
	const settings = serverId ? remoteSettings.data : localSettings.data;
	const remote = api.server.setupMonitoring.useMutation();
	const local = api.admin.setupMonitoring.useMutation();
	const isPending = remote.isPending || local.isPending;

	const form = useForm<FormValues>({
		resolver: zodResolver(schema),
		defaultValues: {
			token: "",
			thresholds: { cpu: 0, memory: 0, disk: 0, windowMinutes: 5 },
		},
	});

	useEffect(() => {
		if (settings) {
			form.reset({
				token: settings.token,
				thresholds: {
					cpu: settings.thresholds.cpu,
					memory: settings.thresholds.memory,
					disk: settings.thresholds.disk ?? 0,
					windowMinutes: settings.thresholds.windowMinutes ?? 5,
				},
			});
		}
	}, [settings, form]);

	const onSubmit = async (values: FormValues) => {
		if (!settings) return;
		const agentConfig = { ...settings, ...values };
		try {
			if (serverId) {
				await remote.mutateAsync({ serverId, agentConfig });
			} else {
				await local.mutateAsync({ agentConfig });
			}
			await Promise.all([
				utils.server.getAgentSettings.invalidate(),
				utils.admin.getAgentSettings.invalidate(),
			]);
			toast.success("Monitoring settings saved and agent redeployed");
			setTimeout(() => {
				utils.server.getAgentMetrics.invalidate();
				utils.server.getAgentLatestContainers.invalidate();
			}, 10_000);
			setOpen(false);
		} catch (error) {
			toast.error("Error saving monitoring settings", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button variant="outline" size="icon" aria-label="Monitoring settings">
					<Settings2 className="size-4" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Monitoring settings</DialogTitle>
					<DialogDescription>
						Saving redeploys the agent with the new settings.
					</DialogDescription>
				</DialogHeader>
				<Form {...form}>
					<form
						id="agent-settings-form"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-4"
					>
						<FormField
							control={form.control}
							name="token"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Token</FormLabel>
									<FormControl>
										<Input
											type="password"
											enablePasswordGenerator
											passwordGeneratorLength={64}
											{...field}
										/>
									</FormControl>
									<FormDescription>
										The agent authenticates with it. Generating a new one
										invalidates the previous token after saving.
									</FormDescription>
									<FormMessage />
								</FormItem>
							)}
						/>
						<fieldset className="grid gap-3">
							<legend className="mb-1 text-sm font-medium">
								Resource alerts
							</legend>
							<p className="text-sm text-muted-foreground">
								Enable “Server threshold reached” in Notifications to receive
								alerts when a rolling average exceeds its limit and when it
								recovers. Set a limit to 0 to disable it.
							</p>
							<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
								{thresholdFields.map(({ name, label }) => (
									<FormField
										key={name}
										control={form.control}
										name={`thresholds.${name}`}
										render={({ field }) => (
											<FormItem>
												<FormLabel>{label}</FormLabel>
												<FormControl>
													<Input
														{...field}
														type="number"
														min={name === "windowMinutes" ? 1 : 0}
														max={name === "windowMinutes" ? 30 : 100}
														step={name === "windowMinutes" ? 1 : "any"}
														value={Number.isNaN(field.value) ? "" : field.value}
														onChange={(event) =>
															field.onChange(event.target.valueAsNumber)
														}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								))}
							</div>
						</fieldset>
					</form>
				</Form>
				<DialogFooter>
					<Button
						type="submit"
						form="agent-settings-form"
						isLoading={isPending}
					>
						Save and redeploy
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
