import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import {
	CheckCircle2,
	CopyIcon,
	Loader2,
	Settings,
	Sparkles,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { type Control, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { api } from "~/utils/api";

const Schema = z.object({
	name: z.string().trim().min(1, { message: "Name is required" }).max(100),
	description: z.string().max(200).optional(),
	serverType: z.enum(["deploy", "build"]).default("deploy"),
	enableDockerCleanup: z.boolean().default(true),
	runSetup: z.boolean().default(true),
});

type Schema = z.infer<typeof Schema>;

type PendingCommand = {
	sshKeyId: string;
	command: string;
	expiresAt: number;
	runSetup: boolean;
};

const isExpired = (pending: PendingCommand | null) =>
	!!pending && Date.now() > pending.expiresAt * 1000;

// Lives in HandleServers, not in the dialog, so closing the dialog while the
// command runs keeps polling and keeps the command.
export const useConnectServer = () => {
	const utils = api.useUtils();
	const [pending, setPending] = useState<PendingCommand | null>(null);
	const { data: connected } = api.server.connectStatus.useQuery(
		{ sshKeyId: pending?.sshKeyId ?? "" },
		{
			enabled: !!pending,
			refetchInterval: (query) =>
				query.state.data || isExpired(pending) ? false : 3000,
		},
	);

	useEffect(() => {
		if (connected) {
			toast.success("Server connected");
			utils.server.invalidate();
			utils.stripe.canCreateMoreServers.invalidate();
			utils.sshKey.all.invalidate();
		}
	}, [connected, utils]);

	return { pending, setPending, connected };
};

interface Props {
	session: ReturnType<typeof useConnectServer>;
	onCompleteSetup: (serverId: string) => void;
	onClose: () => void;
}

export const ConnectServer = ({ session, onCompleteSetup, onClose }: Props) => {
	const { pending, setPending, connected } = session;
	const { data: canCreateMoreServers } =
		api.stripe.canCreateMoreServers.useQuery();
	const { mutateAsync, isPending, error, isError } =
		api.server.generateConnectCommand.useMutation();

	const form = useForm({
		defaultValues: {
			name: "",
			description: "",
			serverType: "deploy",
			enableDockerCleanup: true,
			runSetup: true,
		},
		resolver: zodResolver(Schema),
	});

	const onSubmit = async (data: Schema) => {
		const result = await mutateAsync({
			name: data.name,
			description: data.description || undefined,
			serverType: data.serverType,
			enableDockerCleanup: data.enableDockerCleanup,
		}).catch(() => null);
		if (!result) return;
		setPending({
			sshKeyId: result.sshKeyId,
			expiresAt: result.expiresAt,
			runSetup: data.runSetup,
			command: data.runSetup
				? `curl -fsSL "${window.location.origin}/api/connect/${result.token}?setup=true" | sudo bash`
				: `curl -fsSL ${window.location.origin}/api/connect/${result.token} | sudo bash`,
		});
	};

	if (pending && connected) {
		return (
			<div className="flex flex-col gap-4">
				<div className="flex items-start gap-3 rounded-lg border p-4">
					<CheckCircle2 className="mt-0.5 h-5 w-5 text-green-500" />
					<div className="flex flex-col gap-1 text-sm">
						<span className="font-medium">
							{connected.name} is connected ({connected.ipAddress})
						</span>
						<span className="text-muted-foreground">
							{pending.runSetup
								? "Dokploy is installing Docker, Traefik and the rest of the server requirements. This takes a few minutes."
								: "Complete the setup to install Docker, Traefik and the rest of the server requirements. If the IP address is not right, fix it with Edit Server first."}
						</span>
					</div>
				</div>
				<div className="flex justify-end gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={() => {
							setPending(null);
							onClose();
						}}
					>
						<X />
						Close
					</Button>
					{!pending.runSetup && (
						<Button
							type="button"
							onClick={() => {
								setPending(null);
								onCompleteSetup(connected.serverId);
							}}
						>
							Complete setup <Settings className="size-4" />
						</Button>
					)}
				</div>
			</div>
		);
	}

	if (pending) {
		return (
			<div className="flex flex-col gap-4">
				<div className="flex flex-col gap-2 text-sm">
					<span>
						Run this command on your server as root. It adds Dokploy&apos;s SSH
						key and registers the server
						{pending.runSetup ? ", then Dokploy installs its requirements" : ""}
						. It works once and expires in 1 hour.
					</span>
					<div className="flex items-start justify-between gap-2 rounded-lg bg-muted p-3 font-mono text-xs break-all">
						<span>{pending.command}</span>
						<button
							type="button"
							aria-label="Copy command"
							onClick={() => {
								copy(pending.command);
								toast.success("Copied to clipboard");
							}}
						>
							<CopyIcon className="h-4 w-4 shrink-0 cursor-pointer" />
						</button>
					</div>
				</div>
				{isExpired(pending) ? (
					<AlertBlock type="warning">
						This command expired. Start over to generate a new one.
					</AlertBlock>
				) : (
					<div className="flex items-center gap-3 rounded-lg border p-4 text-sm">
						<Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
						<div className="flex flex-col">
							<span className="font-medium">Waiting for your server…</span>
							<span className="text-muted-foreground">
								This updates by itself when the command runs.
							</span>
						</div>
					</div>
				)}
				<button
					type="button"
					className="self-start text-sm text-muted-foreground underline"
					onClick={() => setPending(null)}
				>
					Start over
				</button>
			</div>
		);
	}

	return (
		<Form {...form}>
			{isError && <AlertBlock type="error">{error?.message}</AlertBlock>}
			<form
				id="hook-form-connect-server"
				onSubmit={form.handleSubmit(onSubmit)}
				className="grid w-full gap-4"
			>
				{canCreateMoreServers === false && (
					<p className="rounded-md border border-yellow-600/30 dark:border-yellow-500/30 bg-yellow-600/5 dark:bg-yellow-500/5 px-3 py-2 text-xs text-muted-foreground">
						<span className="font-medium text-yellow-600 dark:text-yellow-500">
							Server limit reached.
						</span>{" "}
						<Link
							to="/settings/$section"
							params={{ section: "billing" }}
							className="font-medium text-foreground underline-offset-2 hover:underline"
						>
							Add servers to your plan
						</Link>{" "}
						to create more.
					</p>
				)}
				<div className="grid gap-4 sm:grid-cols-2">
					<FormField
						control={form.control}
						name="name"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Name</FormLabel>
								<FormControl>
									<Input placeholder="Production" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="description"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Description</FormLabel>
								<FormControl>
									<Input placeholder="Optional" maxLength={200} {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>
				<ServerTypeField control={form.control} />
				<div className="divide-y divide-border rounded-lg border border-border">
					<FormField
						control={form.control}
						name="enableDockerCleanup"
						render={({ field }) => (
							<FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 px-4 py-3">
								<div className="min-w-0">
									<FormLabel>Docker cleanup</FormLabel>
									<p className="text-xs text-muted-foreground">
										Prune unused images daily.
									</p>
								</div>
								<FormControl>
									<Switch
										checked={field.value}
										onCheckedChange={field.onChange}
									/>
								</FormControl>
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name="runSetup"
						render={({ field }) => (
							<FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 px-4 py-3">
								<div className="min-w-0">
									<FormLabel>Run setup on connect</FormLabel>
									<p className="text-xs text-muted-foreground">
										Installs Docker, Traefik and the rest automatically.
									</p>
								</div>
								<FormControl>
									<Switch
										checked={field.value}
										onCheckedChange={field.onChange}
									/>
								</FormControl>
							</FormItem>
						)}
					/>
				</div>
				<div className="flex justify-end">
					<Button
						type="submit"
						isLoading={isPending}
						disabled={!canCreateMoreServers}
					>
						<Sparkles />
						Generate command
					</Button>
				</div>
			</form>
		</Form>
	);
};

export const ServerTypeField = ({
	control,
	disabled,
}: {
	control: Control<any>;
	disabled?: boolean;
}) => (
	<FormField
		control={control}
		name="serverType"
		render={({ field }) => (
			<FormItem>
				<FormLabel>Type</FormLabel>
				<div className="relative isolate grid grid-cols-2 gap-1 rounded-lg border border-border p-1">
					{(
						[
							["deploy", "Deploy"],
							["build", "Build"],
						] as const
					).map(([value, label]) => (
						<button
							key={value}
							type="button"
							disabled={disabled}
							aria-pressed={field.value === value}
							onClick={() => field.onChange(value)}
							className={
								field.value === value
									? "h-8 rounded-md bg-foreground/10 text-sm font-medium text-foreground ring-1 ring-muted-foreground/30"
									: "h-8 rounded-md text-sm text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
							}
						>
							{label}
						</button>
					))}
					<TabIndicator variant="segment" />
				</div>
				<p className="text-xs text-muted-foreground">
					{field.value === "build"
						? "Only builds images. It won't show up as a deploy target."
						: "Runs your applications, databases and compose services."}
				</p>
				<FormMessage />
			</FormItem>
		)}
	/>
);
