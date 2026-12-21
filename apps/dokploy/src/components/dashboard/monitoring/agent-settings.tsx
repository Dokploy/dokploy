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
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";

const schema = z.object({
	url: z.string().url(),
	token: z.string().min(1),
	headers: z.string(),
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
			url: "",
			token: "",
			headers: "",
		},
	});

	useEffect(() => {
		if (settings) {
			form.reset({
				url: settings.url,
				token: settings.token,
				headers: settings.headers,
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
						{serverId && (
							<FormField
								control={form.control}
								name="url"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Dokploy URL</FormLabel>
										<FormControl>
											<Input {...field} />
										</FormControl>
										<FormDescription>
											Where the agent sends its metrics.
										</FormDescription>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}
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
						{serverId && (
							<FormField
								control={form.control}
								name="headers"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Extra headers</FormLabel>
										<FormControl>
											<Textarea
												rows={3}
												placeholder="CF-Access-Client-Id: xxx, CF-Access-Client-Secret: yyy"
												{...field}
											/>
										</FormControl>
										<FormDescription>
											Sent with every report, e.g. Cloudflare Access service
											tokens. Format: Name: value, Name2: value2
										</FormDescription>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}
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
