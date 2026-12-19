import copy from "copy-to-clipboard";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { DrawerLogs } from "~/components/shared/drawer-logs";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ShowDeployment } from "../../application/deployments/show-deployment";
import { type LogLine, parseLogs } from "../../docker/logs/utils";
import { EditScript } from "./edit-script";
import { ValidateServer } from "./validate-server";

interface Props {
	serverId: string;
	children?: React.ReactNode;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	defaultTab?: string;
}

export const SetupServer = ({
	serverId,
	children,
	open,
	onOpenChange,
	defaultTab = "setup",
}: Props) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const isOpen = open ?? uncontrolledOpen;
	const setIsOpen = onOpenChange ?? setUncontrolledOpen;
	const { data: server } = api.server.one.useQuery(
		{
			serverId,
		},
		{
			enabled: !!serverId,
		},
	);

	const [activeLog, setActiveLog] = useState<string | null>(null);
	const [tab, setTab] = useState(defaultTab);
	const isBuildServer = server?.serverType === "build";
	const [isDrawerOpen, setIsDrawerOpen] = useState(false);
	const [filteredLogs, setFilteredLogs] = useState<LogLine[]>([]);
	const [isDeploying, setIsDeploying] = useState(false);
	api.server.setupWithLogs.useSubscription(
		{
			serverId: serverId,
		},
		{
			enabled: isDeploying,
			onData(log) {
				if (!isDrawerOpen) {
					setIsDrawerOpen(true);
				}

				if (log === "Deployment completed successfully!") {
					setIsDeploying(false);
				}
				const parsedLogs = parseLogs(log);
				setFilteredLogs((prev) => [...prev, ...parsedLogs]);
			},
			onError(error) {
				console.error("Deployment logs error:", error);
				setIsDeploying(false);
			},
		},
	);

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			{open !== undefined ? null : children ? (
				<DialogTrigger asChild>{children}</DialogTrigger>
			) : (
				<DialogTrigger asChild>
					<Button className="w-full" size="sm">
						Setup server
					</Button>
				</DialogTrigger>
			)}
			<DialogContent
				className="sm:max-w-2xl"
				resizeKey={tab}
				onCloseAutoFocus={(e) => e.preventDefault()}
				// Radix reports the click on the logs drawer's close button after the drawer is already gone, so check where it landed.
				onInteractOutside={(e) => {
					if (
						isDrawerOpen ||
						(e.target as Element | null)?.closest?.(
							'[data-slot="sheet-content"]',
						)
					)
						e.preventDefault();
				}}
			>
				<DialogHeader>
					<DialogTitle>Setup server</DialogTitle>
				</DialogHeader>
				{!server?.sshKeyId ? (
					<p className="text-xs text-yellow-600 dark:text-yellow-500">
						Assign an SSH key to this server (Edit server) before setting it up.
					</p>
				) : (
					<div className="grid w-full gap-4">
						<p className="text-xs text-muted-foreground">
							Connect as root, or as a user with passwordless sudo.
						</p>

						<Tabs value={tab} onValueChange={setTab} className="min-w-0">
							<TabsList className="relative isolate grid w-full grid-cols-2">
								<TabsTrigger value="setup">1. Setup</TabsTrigger>
								<TabsTrigger value="check">2. Check</TabsTrigger>
								<TabIndicator variant="tab" />
							</TabsList>
							<TabsContent value="setup" className="outline-hidden">
								<div className="flex flex-col gap-4 pt-2">
									<SetupBlock
										title="Paste this key in your provider"
										description="Most providers ask for an SSH key when you create the server."
									>
										<CopyField value={server?.sshKey?.publicKey ?? ""} wrap />
									</SetupBlock>
									<SetupBlock
										title="Or run this on the server"
										description={`Log in with ssh ${server?.username}@${server?.ipAddress} and run:`}
									>
										<CopyField
											value={`echo "${server?.sshKey?.publicKey}" >> ~/.ssh/authorized_keys`}
											wrap
										/>
									</SetupBlock>
									<div className="flex flex-col gap-3 border-t border-border pt-4">
										<div className="flex flex-col gap-0.5">
											<span className="text-sm font-medium">
												Install Dokploy on the server
											</span>
											<span className="text-xs text-muted-foreground">
												Installs Docker, joins Swarm and starts Traefik. Takes a
												few minutes.
											</span>
										</div>
										<div className="flex gap-2">
											<DialogAction
												title="Setup server?"
												type="default"
												description="This runs the setup script on the server."
												onClick={async () => {
													setIsDeploying(true);
												}}
											>
												<Button>Setup server</Button>
											</DialogAction>
											<EditScript serverId={server?.serverId || ""} />
										</div>
									</div>
									<ShowDeployment
										open={activeLog !== null}
										onClose={() => setActiveLog(null)}
										logPath={activeLog}
									/>
									<p className="text-xs text-muted-foreground">
										Works best on Ubuntu 18.04–24.04, Debian 10–12, Fedora 40
										and CentOS 8–9.{" "}
										<a
											href="https://docs.dokploy.com/docs/core/remote-servers/instructions#requirements"
											target="_blank"
											rel="noopener noreferrer"
											className="font-medium text-foreground underline-offset-4 hover:underline"
										>
											Read the guide →
										</a>
									</p>
								</div>
							</TabsContent>
							<TabsContent value="check" className="outline-hidden pt-2">
								<ValidateServer serverId={serverId} />
							</TabsContent>
						</Tabs>
					</div>
				)}
			</DialogContent>
			<DrawerLogs
				isOpen={isDrawerOpen}
				onClose={() => {
					setIsDrawerOpen(false);
					setFilteredLogs([]);
					setIsDeploying(false);
				}}
				filteredLogs={filteredLogs}
			/>
		</Dialog>
	);
};

function SetupBlock({
	title,
	description,
	children,
}: {
	title: string;
	description: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex flex-col gap-0.5">
				<span className="text-sm font-medium">{title}</span>
				<span className="text-xs text-muted-foreground">{description}</span>
			</div>
			{children}
		</div>
	);
}

function CopyField({ value, wrap }: { value: string; wrap?: boolean }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 py-1.5 pr-1.5 pl-3">
			<code
				className={cn(
					"min-w-0 flex-1 py-0.5 font-mono text-xs text-muted-foreground",
					wrap ? "line-clamp-2 break-all" : "truncate",
				)}
			>
				{value}
			</code>
			<Button
				type="button"
				variant="ghost"
				size="icon-sm"
				className="size-6 shrink-0 text-muted-foreground"
				aria-label="Copy"
				onClick={() => {
					copy(value);
					setCopied(true);
					toast.success("Copied to clipboard");
					setTimeout(() => setCopied(false), 1500);
				}}
			>
				{copied ? (
					<Check className="size-3.5" />
				) : (
					<Copy className="size-3.5" />
				)}
			</Button>
		</div>
	);
}
