import {
	Link,
	useLocation,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import copy from "copy-to-clipboard";
import type { FlagComponent } from "country-flag-icons/react/3x2";
import { AU, CA, DE, GB, IN, NL, SG, US } from "country-flag-icons/react/3x2";
import { addDays, format, formatDistanceToNow } from "date-fns";
import {
	ChevronRight,
	CircleArrowUp,
	Copy,
	CreditCard,
	FileText,
	Loader2,
	Lock,
	Play,
	Plus,
	Power,
	RotateCw,
	Server,
	Shield,
	Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LOCAL_SERVER } from "~/components/dashboard/infrastructure/sections";
import {
	ServerServicesList,
	useServerServices,
} from "~/components/dashboard/settings/servers/server-services-list";
import { AlertBlock } from "~/components/shared/alert-block";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	ListToolbar,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

const navigationItems = [
	{
		name: "Subscription",
		href: "/dashboard/settings/billing",
		icon: CreditCard,
	},
	{
		name: "Cloud Servers",
		href: "/dashboard/settings/cloud-servers",
		icon: Server,
	},
	{
		name: "Invoices",
		href: "/dashboard/settings/invoices",
		icon: FileText,
	},
] as const;

const STATUS_MAP: Record<
	string,
	{ label: string; tone: "muted" | "success" | "warning" | "error" }
> = {
	provisioning: { label: "Provisioning", tone: "warning" },
	configuring: { label: "Installing Dokploy", tone: "warning" },
	ready: { label: "Ready", tone: "success" },
	upgrading: { label: "Upgrading", tone: "warning" },
	error: { label: "Failed", tone: "error" },
	suspended: { label: "Payment failed", tone: "error" },
	terminating: { label: "Terminating", tone: "muted" },
};

const REGION_FLAGS: Record<string, FlagComponent> = {
	AU,
	CA,
	DE,
	GB,
	IN,
	NL,
	SG,
	US,
};

export function RegionLabel({
	countryCode,
	name,
}: {
	countryCode?: string | null;
	name: string;
}) {
	const Flag = countryCode ? REGION_FLAGS[countryCode] : undefined;
	return (
		<span className="inline-flex items-center gap-1.5">
			{Flag && (
				<Flag title={name} className="h-3 w-[18px] shrink-0 rounded-[2px]" />
			)}
			{name}
		</span>
	);
}

const UNPAID_GRACE_DAYS = 2;
export const EXTRA_BANDWIDTH_PRICE = "$0.03";

function formatPrice(priceCents: number) {
	return `$${(priceCents / 100).toFixed(2)}/mo`;
}

const CONTINENT_ORDER = ["Europe", "Americas", "Asia-Pacific"];

function PlanOptions({
	plans,
	value,
	onChange,
}: {
	plans: Plan[];
	value: string;
	onChange: (id: string) => void;
}) {
	return (
		<div className="divide-y divide-border overflow-hidden app-sheet">
			{plans.map((p) => (
				<button
					key={p.id}
					type="button"
					onClick={() => onChange(p.id)}
					className={cn(
						"flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors",
						value === p.id ? "bg-foreground/[0.06]" : "hover:bg-muted",
					)}
				>
					<span
						className={cn(
							"flex size-4 shrink-0 items-center justify-center rounded-full border",
							value === p.id
								? "border-foreground"
								: "border-muted-foreground/30",
						)}
					>
						{value === p.id && (
							<span className="size-2 rounded-full bg-foreground" />
						)}
					</span>
					<span className="flex min-w-0 flex-1 flex-col">
						<span className="text-sm font-medium">{p.name}</span>
						<span className="truncate text-xs text-muted-foreground">
							{p.cpus} vCPU · {p.memoryGb} GB RAM · {p.storageGb} GB NVMe ·{" "}
							{p.transferTb} TB transfer
						</span>
					</span>
					<span className="shrink-0 text-sm tabular-nums">
						{formatPrice(p.priceCents)}
					</span>
				</button>
			))}
		</div>
	);
}

function OrderServerDialog() {
	const [open, setOpen] = useState(false);
	const [selectedPlan, setSelectedPlan] = useState<string>("");
	const [selectedZone, setSelectedZone] = useState<string>("");

	const { data: plans, isLoading: loadingPlans } =
		api.cloudServer.getPlans.useQuery(undefined, { enabled: open });
	const { data: zones, isLoading: loadingZones } =
		api.cloudServer.getDataCenters.useQuery(undefined, { enabled: open });

	const isLoadingOptions = loadingPlans || loadingZones;

	const purchase = api.cloudServer.purchase.useMutation({
		onSuccess: ({ url }) => {
			window.location.href = url;
		},
		onError: (err) => {
			toast.error(err.message);
		},
	});

	const plan = plans?.find((p) => p.id === selectedPlan);
	const selectedZoneInfo = zones?.find((z) => z.id === selectedZone);

	const availableZones = selectedPlan
		? zones?.filter((z) => z.plans.includes(selectedPlan))
		: zones;

	const groupedZones = availableZones?.reduce<Record<string, typeof zones>>(
		(acc, z) => {
			if (!acc[z.continent]) acc[z.continent] = [];
			acc[z.continent]!.push(z);
			return acc;
		},
		{},
	);

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button size="sm">
					<Plus className="size-3.5" />
					New cloud server
				</Button>
			</DialogTrigger>
			<DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>New cloud server</DialogTitle>
					<DialogDescription>
						We set it up for you. Ready in about 5 minutes.
					</DialogDescription>
				</DialogHeader>

				<div className="space-y-4 pt-2">
					{isLoadingOptions ? (
						<div className="flex flex-col items-center justify-center py-8 gap-3 text-muted-foreground">
							<Loader2 className="size-6 animate-spin" />
							<p className="text-sm">Loading available plans...</p>
						</div>
					) : (
						<div className="space-y-5">
							{/* Plan cards */}
							<div className="space-y-2">
								<Label>Plan</Label>
								<PlanOptions
									plans={plans ?? []}
									value={selectedPlan}
									onChange={(id) => {
										setSelectedPlan(id);
										const zone = zones?.find((z) => z.id === selectedZone);
										if (zone && !zone.plans.includes(id)) {
											setSelectedZone("");
										}
									}}
								/>
								<p className="text-xs text-muted-foreground">
									Transfer above the included amount is {EXTRA_BANDWIDTH_PRICE}
									/GB. Need something else? <ContactLink />
								</p>
							</div>

							{/* Zone selector grouped by continent */}
							<div className="space-y-2">
								<Label>Location</Label>
								<Select value={selectedZone} onValueChange={setSelectedZone}>
									<SelectTrigger>
										<SelectValue placeholder="Select a location..." />
									</SelectTrigger>
									<SelectContent
										position="popper"
										side="bottom"
										sideOffset={4}
										className="max-h-64 overflow-y-auto"
									>
										{CONTINENT_ORDER.filter((c) => groupedZones?.[c]).map(
											(continent) => (
												<div key={continent}>
													<div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
														{continent}
													</div>
													{groupedZones?.[continent]?.map((z) => (
														<SelectItem key={z.id} value={z.id}>
															<RegionLabel
																countryCode={z.countryCode}
																name={z.description}
															/>
														</SelectItem>
													))}
												</div>
											),
										)}
									</SelectContent>
								</Select>
							</div>

							<Button
								className="w-full"
								disabled={!selectedPlan || !selectedZone || purchase.isPending}
								onClick={() => {
									if (!selectedPlan || !selectedZone) return;
									purchase.mutate({
										plan: selectedPlan,
										zone: selectedZone,
									});
								}}
							>
								{purchase.isPending ? (
									<>
										<Loader2 className="size-4 mr-2 animate-spin" />
										Redirecting to checkout...
									</>
								) : (
									`Continue to payment${plan ? ` · ${formatPrice(plan.priceCents)}` : ""}`
								)}
							</Button>
						</div>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}

const POWER_ACTION_LABELS = {
	reboot: "Restarting",
	shutdown: "Stopping",
	power_on: "Starting",
} as const;

type PowerAction = keyof typeof POWER_ACTION_LABELS;

function PowerControls({
	cloudServerId,
	powerState,
}: {
	cloudServerId: string;
	powerState?: string;
}) {
	const utils = api.useUtils();
	const [pending, setPending] = useState<{
		id: number;
		action: PowerAction;
	} | null>(null);

	const { data: actionStatus } = api.cloudServer.powerActionStatus.useQuery(
		{ cloudServerId, actionId: pending?.id ?? 0 },
		{ enabled: !!pending, refetchInterval: 3000 },
	);

	useEffect(() => {
		if (!pending || !actionStatus || actionStatus.status === "in-progress") {
			return;
		}
		if (actionStatus.status === "errored") {
			toast.error(`${POWER_ACTION_LABELS[pending.action]} the server failed`);
		}
		setPending(null);
		utils.cloudServer.vmInfo.invalidate({ cloudServerId });
	}, [actionStatus, pending, cloudServerId, utils]);

	const powerAction = api.cloudServer.powerAction.useMutation({
		onSuccess: (action, { action: type }) =>
			setPending({ id: action.id, action: type }),
		onError: (err) => toast.error(err.message),
	});

	const run = (action: PowerAction) =>
		powerAction.mutate({ cloudServerId, action });

	if (pending || powerAction.isPending) {
		return (
			<StatusPill>
				{pending ? POWER_ACTION_LABELS[pending.action] : "Sending"}…
			</StatusPill>
		);
	}

	if (powerState === "off") {
		return (
			<>
				<StatusPill>Stopped</StatusPill>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
							onClick={() => run("power_on")}
						>
							<Play className="size-3.5" />
						</Button>
					</TooltipTrigger>
					<TooltipContent>Start server</TooltipContent>
				</Tooltip>
			</>
		);
	}

	if (powerState !== "active") return null;

	return (
		<>
			<Tooltip>
				<DialogAction
					title="Restart server?"
					description="The server will reboot. Your applications will be unavailable for a minute or two."
					onClick={() => run("reboot")}
				>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
						>
							<RotateCw className="size-3.5" />
						</Button>
					</TooltipTrigger>
				</DialogAction>
				<TooltipContent>Restart server</TooltipContent>
			</Tooltip>
			<Tooltip>
				<DialogAction
					title="Stop server?"
					description="The server will shut down and your applications will be offline until you start it again. Stopped servers are still billed."
					type="destructive"
					onClick={() => run("shutdown")}
				>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
						>
							<Power className="size-3.5" />
						</Button>
					</TooltipTrigger>
				</DialogAction>
				<TooltipContent>Stop server</TooltipContent>
			</Tooltip>
		</>
	);
}

const IN_PROGRESS_STATUSES = [
	"provisioning",
	"configuring",
	"upgrading",
	"terminating",
];

type CloudServerItem = RouterOutputs["cloudServer"]["list"][number];
type Plan = RouterOutputs["cloudServer"]["getPlans"][number];

function ContactLink() {
	return (
		<a
			href="https://dokploy.com/contact"
			target="_blank"
			rel="noreferrer"
			className="underline underline-offset-4 hover:text-foreground"
		>
			Contact us
		</a>
	);
}

function DetailItem({
	label,
	value,
	copyValue,
}: {
	label: string;
	value: React.ReactNode;
	copyValue?: string;
}) {
	return (
		<div className="flex h-7 items-center justify-between gap-4 min-w-0">
			<span className="text-muted-foreground shrink-0">{label}</span>
			<span className="flex items-center gap-1 min-w-0 text-foreground">
				<span className="truncate">{value}</span>
				{copyValue && (
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant="ghost"
								size="icon"
								className="size-6 shrink-0"
								onClick={() => {
									copy(copyValue);
									toast.success(`${label} copied`);
								}}
							>
								<Copy className="size-3" />
							</Button>
						</TooltipTrigger>
						<TooltipContent>Copy {label}</TooltipContent>
					</Tooltip>
				)}
			</span>
		</div>
	);
}

function formatMoney(amount: number, currency: string) {
	const formatter = new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: currency.toUpperCase(),
	});
	const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
	return formatter.format(amount / 10 ** digits);
}

type FirewallRule = RouterOutputs["cloudServer"]["firewall"]["rules"][number];

const ANYWHERE = ["0.0.0.0/0", "::/0"];

const FIREWALL_PRESETS = [
	{ label: "PostgreSQL", port: "5432" },
	{ label: "MySQL", port: "3306" },
	{ label: "Redis", port: "6379" },
	{ label: "MongoDB", port: "27017" },
];

const isAnywhere = (sources: string[]) =>
	ANYWHERE.every((a) => sources.includes(a)) && sources.length === 2;

function formatSources(sources: string[]) {
	return isAnywhere(sources) ? "Anywhere" : sources.join(", ");
}

function FirewallRuleRow({
	rule,
	locked,
	onRemove,
}: {
	rule: FirewallRule;
	locked?: boolean;
	onRemove?: () => void;
}) {
	return (
		<div className="grid h-10 grid-cols-[72px_120px_1fr_32px] items-center gap-2 px-3 text-[14px]">
			<span className="text-xs font-medium uppercase text-muted-foreground">
				{rule.protocol}
			</span>
			<span className="font-mono text-xs">
				{rule.protocol === "icmp" ? "—" : rule.ports}
			</span>
			<span className="truncate text-muted-foreground">
				{formatSources(rule.sources)}
			</span>
			{locked ? (
				<Tooltip>
					<TooltipTrigger asChild>
						<Lock className="size-3.5 justify-self-center text-muted-foreground/60" />
					</TooltipTrigger>
					<TooltipContent>
						{isAnywhere(rule.sources)
							? "Required by Dokploy to manage this server"
							: "Private network: only your own servers in this region"}
					</TooltipContent>
				</Tooltip>
			) : (
				<Button
					variant="ghost"
					size="icon-sm"
					className="justify-self-center text-muted-foreground hover:text-destructive"
					aria-label="Remove rule"
					onClick={onRemove}
				>
					<Trash2 className="size-3.5" />
				</Button>
			)}
		</div>
	);
}

function FirewallDialog({ cloudServerId }: { cloudServerId: string }) {
	const [open, setOpen] = useState(false);
	const [rules, setRules] = useState<FirewallRule[] | null>(null);
	const [protocol, setProtocol] = useState<"tcp" | "udp" | "icmp">("tcp");
	const [ports, setPorts] = useState("");
	const [sources, setSources] = useState("");

	const { data, isLoading, error } = api.cloudServer.firewall.useQuery(
		{ cloudServerId },
		{ enabled: open, refetchOnWindowFocus: false },
	);

	useEffect(() => {
		if (data && rules === null) setRules(data.rules);
	}, [data, rules]);

	const utils = api.useUtils();
	const onFirewallChanged = (
		result: RouterOutputs["cloudServer"]["firewall"],
		message: string,
	) => {
		setRules(result.rules);
		utils.cloudServer.firewall.setData({ cloudServerId }, result);
		toast.success(message);
	};

	const update = api.cloudServer.updateFirewall.useMutation({
		onSuccess: (result) =>
			onFirewallChanged(
				result,
				data?.enabled ? "Firewall updated" : "Firewall enabled",
			),
		onError: (err) => toast.error(err.message),
	});

	const disable = api.cloudServer.disableFirewall.useMutation({
		onSuccess: (result) => onFirewallChanged(result, "Firewall disabled"),
		onError: (err) => toast.error(err.message),
	});

	const isDirty =
		!!data && !!rules && JSON.stringify(rules) !== JSON.stringify(data.rules);
	const canSave = !!data && (!data.enabled || isDirty);

	const addRule = () => {
		const parsedSources = sources
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		const ruleSources = parsedSources.length ? parsedSources : ANYWHERE;
		if (protocol !== "icmp" && !ports.trim()) {
			toast.error("Enter a port or a range, like 8080 or 8000-9000");
			return;
		}
		const rule: FirewallRule =
			protocol === "icmp"
				? { protocol, sources: ruleSources }
				: { protocol, ports: ports.trim(), sources: ruleSources };
		setRules((current) => [...(current ?? []), rule]);
		setPorts("");
		setSources("");
	};

	return (
		<Tooltip>
			<Dialog
				open={open}
				onOpenChange={(value) => {
					setOpen(value);
					if (!value) setRules(null);
				}}
			>
				<DialogTrigger asChild>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
						>
							<Shield className="size-3.5" />
						</Button>
					</TooltipTrigger>
				</DialogTrigger>
				<DialogContent className="max-w-2xl">
					<DialogHeader>
						<DialogTitle>Firewall</DialogTitle>
						<DialogDescription>
							Incoming traffic is blocked unless a rule allows it. Outgoing
							traffic is always allowed.
						</DialogDescription>
					</DialogHeader>

					{isLoading || (!rules && !error) ? (
						<div className="flex justify-center py-6">
							<Loader2 className="size-5 animate-spin text-muted-foreground" />
						</div>
					) : error ? (
						<AlertBlock type="error">{error.message}</AlertBlock>
					) : (
						<div className="space-y-4">
							{!data?.enabled && (
								<AlertBlock type="warning">
									No firewall: every port on this server is open. Enable it to
									only allow the ports below.
								</AlertBlock>
							)}
							<div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
								<div className="app-label grid grid-cols-[72px_120px_1fr_32px] gap-2 px-3 py-2.5">
									<span>Protocol</span>
									<span>Ports</span>
									<span>Sources</span>
									<span />
								</div>
								{data?.systemRules.map((rule) => (
									<FirewallRuleRow
										key={`system-${rule.protocol}-${"ports" in rule ? rule.ports : ""}`}
										rule={rule}
										locked
									/>
								))}
								{rules?.map((rule, index) => (
									<FirewallRuleRow
										key={`${rule.protocol}-${"ports" in rule ? rule.ports : ""}-${index}`}
										rule={rule}
										onRemove={() =>
											setRules((current) =>
												(current ?? []).filter((_, i) => i !== index),
											)
										}
									/>
								))}
							</div>

							<div className="space-y-2">
								<Label>Add a rule</Label>
								<div className="grid grid-cols-[110px_1fr_1fr_auto] gap-2">
									<Select
										value={protocol}
										onValueChange={(value) =>
											setProtocol(value as "tcp" | "udp" | "icmp")
										}
									>
										<SelectTrigger>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="tcp">TCP</SelectItem>
											<SelectItem value="udp">UDP</SelectItem>
											<SelectItem value="icmp">ICMP</SelectItem>
										</SelectContent>
									</Select>
									<Input
										placeholder="5432 or 8000-9000"
										value={ports}
										onChange={(e) => setPorts(e.target.value)}
										disabled={protocol === "icmp"}
									/>
									<Input
										placeholder="Anywhere, or 1.2.3.4, 10.0.0.0/8"
										value={sources}
										onChange={(e) => setSources(e.target.value)}
									/>
									<Button
										variant="outline"
										size="icon"
										aria-label="Add rule"
										onClick={addRule}
									>
										<Plus className="size-4" />
									</Button>
								</div>
								<div className="flex flex-wrap gap-1.5">
									{FIREWALL_PRESETS.map((preset) => (
										<button
											key={preset.label}
											type="button"
											className="h-6 rounded-md border border-border px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
											onClick={() => {
												setProtocol("tcp");
												setPorts(preset.port);
											}}
										>
											{preset.label} {preset.port}
										</button>
									))}
								</div>
								<p className="text-xs text-muted-foreground">
									Leave sources empty to allow any IP. Only open database ports
									to the IPs that need them.
								</p>
							</div>
						</div>
					)}

					<DialogFooter className="sm:justify-between">
						<div>
							{data?.enabled && (
								<DialogAction
									title="Disable firewall?"
									description="The firewall will be removed and every port on this server will be open to the internet."
									type="destructive"
									onClick={() => disable.mutate({ cloudServerId })}
								>
									<Button
										variant="ghost"
										className="text-muted-foreground hover:text-destructive"
										isLoading={disable.isPending}
									>
										Disable firewall
									</Button>
								</DialogAction>
							)}
						</div>
						<div className="flex gap-2">
							<Button variant="secondary" onClick={() => setOpen(false)}>
								Close
							</Button>
							<Button
								isLoading={update.isPending}
								disabled={!canSave}
								onClick={() => {
									if (rules) update.mutate({ cloudServerId, rules });
								}}
							>
								{data?.enabled ? "Save changes" : "Enable firewall"}
							</Button>
						</div>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<TooltipContent>Firewall</TooltipContent>
		</Tooltip>
	);
}

function UpgradeServerDialog({ cloudServerId }: { cloudServerId: string }) {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const [selectedPlan, setSelectedPlan] = useState("");

	const { data: options, isLoading } = api.cloudServer.upgradeOptions.useQuery(
		{ cloudServerId },
		{ enabled: open },
	);
	const { data: preview, isFetching: isLoadingPreview } =
		api.cloudServer.upgradePreview.useQuery(
			{ cloudServerId, plan: selectedPlan },
			{ enabled: open && !!selectedPlan, refetchOnWindowFocus: false },
		);

	const upgrade = api.cloudServer.upgrade.useMutation({
		onSuccess: () => {
			toast.success(
				"Upgrade started. Your server will be back online in a few minutes.",
			);
			setOpen(false);
			utils.cloudServer.list.invalidate();
		},
		onError: (err) => toast.error(err.message),
	});

	return (
		<Tooltip>
			<Dialog
				open={open}
				onOpenChange={(value) => {
					setOpen(value);
					if (!value) setSelectedPlan("");
				}}
			>
				<DialogTrigger asChild>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
						>
							<CircleArrowUp className="size-3.5" />
						</Button>
					</TooltipTrigger>
				</DialogTrigger>
				<DialogContent className="max-w-lg">
					<DialogHeader>
						<DialogTitle>Upgrade server</DialogTitle>
						<DialogDescription>
							Move this server to a bigger plan. Your IP address, apps and data
							stay the same.
						</DialogDescription>
					</DialogHeader>

					{isLoading ? (
						<div className="flex justify-center py-6">
							<Loader2 className="size-5 animate-spin text-muted-foreground" />
						</div>
					) : !options?.length ? (
						<p className="text-sm text-muted-foreground py-4">
							This server is already on the largest plan available in its
							location. Need something bigger? <ContactLink />
						</p>
					) : (
						<div className="space-y-4">
							<PlanOptions
								plans={options}
								value={selectedPlan}
								onChange={setSelectedPlan}
							/>
							<p className="text-xs text-muted-foreground">
								None of these fit your workload? <ContactLink />
							</p>

							{selectedPlan && (
								<div className="space-y-1 rounded-lg border border-border px-3 py-2.5 text-[14px]">
									{isLoadingPreview || !preview ? (
										<div className="flex items-center gap-2 text-muted-foreground">
											<Loader2 className="size-4 animate-spin" />
											Calculating price...
										</div>
									) : (
										<>
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													Due today (prorated)
												</span>
												<span className="font-medium">
													{formatMoney(preview.amountDue, preview.currency)}
												</span>
											</div>
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													Then, per month
												</span>
												<span className="font-medium">
													{formatMoney(
														preview.newMonthlyAmount,
														preview.currency,
													)}
												</span>
											</div>
										</>
									)}
								</div>
							)}

							<AlertBlock type="warning">
								The server will be offline for a few minutes while it is
								resized. The disk grows with the new plan, so this can't be
								undone.
							</AlertBlock>
						</div>
					)}

					<DialogFooter>
						<Button variant="secondary" onClick={() => setOpen(false)}>
							Cancel
						</Button>
						<Button
							isLoading={upgrade.isPending}
							disabled={!preview || isLoadingPreview}
							onClick={() => {
								if (!preview) return;
								upgrade.mutate({
									cloudServerId,
									plan: selectedPlan,
									prorationDate: preview.prorationDate,
								});
							}}
						>
							{preview && !isLoadingPreview
								? `Upgrade and pay ${formatMoney(preview.amountDue, preview.currency)}`
								: "Upgrade"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<TooltipContent>Upgrade server</TooltipContent>
		</Tooltip>
	);
}

function TerminateServerDialog({
	serverId,
	serverName,
	onConfirm,
}: {
	serverId: string | null;
	serverName: string;
	onConfirm: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [confirmation, setConfirmation] = useState("");
	const { services, isLoading, deletingId, deleteService } = useServerServices(
		serverId ?? "",
		open && !!serverId,
	);
	const hasServices = (services?.length ?? 0) > 0;

	return (
		<Tooltip>
			<Dialog
				open={open}
				onOpenChange={(value) => {
					setOpen(value);
					if (!value) setConfirmation("");
				}}
			>
				<DialogTrigger asChild>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground hover:text-destructive"
						>
							<Trash2 className="size-3.5" />
						</Button>
					</TooltipTrigger>
				</DialogTrigger>
				<DialogContent className="sm:max-w-lg">
					<DialogHeader>
						<DialogTitle>Terminate server</DialogTitle>
						<DialogDescription>
							This will permanently destroy the server and all data on it. This
							action cannot be undone. The unused time of the period you already
							paid is added to your balance as credit and discounted from your
							next invoice.
						</DialogDescription>
					</DialogHeader>
					{isLoading ? (
						<div className="flex justify-center py-6">
							<Loader2 className="size-5 animate-spin text-muted-foreground" />
						</div>
					) : hasServices ? (
						<div className="flex flex-col gap-3">
							<AlertBlock type="warning">
								This server has {services?.length} service
								{services?.length === 1 ? "" : "s"}. Delete them or move them to
								another server before terminating it.
							</AlertBlock>
							<ServerServicesList
								services={services ?? []}
								deletingId={deletingId}
								onDelete={deleteService}
							/>
						</div>
					) : (
						<div className="space-y-2">
							<Label className="flex flex-wrap items-center gap-1 leading-relaxed">
								To confirm, type
								<Badge
									variant="outline"
									className="p-2 rounded-md cursor-pointer hover:border-primary"
									onClick={() => {
										copy(serverName);
										toast.success("Copied to clipboard. Be careful!");
									}}
								>
									{serverName}
									<Copy className="size-3.5 ml-1 text-muted-foreground" />
								</Badge>
								in the box below:
							</Label>
							<Input
								value={confirmation}
								onChange={(e) => setConfirmation(e.target.value)}
								placeholder="Enter the server name to confirm"
								autoComplete="off"
							/>
						</div>
					)}
					<DialogFooter>
						<Button variant="secondary" onClick={() => setOpen(false)}>
							Cancel
						</Button>
						<Button
							variant="destructive"
							disabled={hasServices || confirmation !== serverName}
							onClick={() => {
								onConfirm();
								setOpen(false);
							}}
						>
							Terminate
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<TooltipContent>Terminate server</TooltipContent>
		</Tooltip>
	);
}

function CloudServerRow({
	server: s,
	plan,
	onReconnect,
	isReconnecting,
	onDelete,
	onUpdatePayment,
	isOpeningPortal,
}: {
	server: CloudServerItem;
	plan?: Plan;
	onReconnect: () => void;
	isReconnecting: boolean;
	onDelete: () => void;
	onUpdatePayment: () => void;
	isOpeningPortal: boolean;
}) {
	const [open, setOpen] = useState(false);
	const status = STATUS_MAP[s.status] ?? STATUS_MAP.error!;
	const hasVm = s.status === "ready" && !!s.providerVmId;

	const { data: vm } = api.cloudServer.vmInfo.useQuery(
		{ cloudServerId: s.cloudServerId },
		{ enabled: hasVm },
	);

	const regionName = vm?.regionName ?? s.regionName;

	return (
		<Collapsible
			open={open}
			onOpenChange={setOpen}
			className="border-b border-border last:border-b-0"
		>
			<div className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-muted">
				<CollapsibleTrigger asChild>
					<button
						type="button"
						className="flex min-w-0 flex-1 basis-60 items-center gap-3 text-left"
					>
						<ChevronRight
							className={cn(
								"size-3.5 shrink-0 text-muted-foreground transition-transform",
								open && "rotate-90",
							)}
						/>
						<div className="flex min-w-0 flex-col gap-0.5">
							<div className="flex min-w-0 items-center gap-2 text-sm font-medium">
								<span className="truncate">
									{s.hostname ?? s.cloudServerId}
								</span>
								<span className="shrink-0 text-xs font-normal text-muted-foreground">
									{plan?.name ?? s.plan}
									{plan && ` · ${formatPrice(plan.priceCents)}`}
								</span>
							</div>
							<div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
								<RegionLabel countryCode={s.countryCode} name={regionName} />
								{s.ipAddress && (
									<span className="truncate">· {s.ipAddress}</span>
								)}
								<span className="shrink-0">
									·{" "}
									{formatDistanceToNow(new Date(s.createdAt), {
										addSuffix: true,
									})}
								</span>
							</div>
						</div>
					</button>
				</CollapsibleTrigger>

				<div className="flex shrink-0 items-center gap-3">
					<StatusPill tone={status.tone}>{status.label}</StatusPill>
					<div className="app-row-actions flex shrink-0 items-center">
						{hasVm && (
							<PowerControls
								cloudServerId={s.cloudServerId}
								powerState={vm?.status}
							/>
						)}
						{hasVm && <FirewallDialog cloudServerId={s.cloudServerId} />}
						{s.status === "ready" && s.stripeSubscriptionId && (
							<UpgradeServerDialog cloudServerId={s.cloudServerId} />
						)}
						{s.status === "suspended" && (
							<Button
								variant="outline"
								size="sm"
								className="mr-1.5"
								onClick={onUpdatePayment}
								disabled={isOpeningPortal}
							>
								Update payment
							</Button>
						)}
						{(s.status === "ready" || s.status === "suspended") &&
							!s.serverId && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="outline"
											size="sm"
											className="mr-1.5"
											onClick={onReconnect}
											isLoading={isReconnecting}
										>
											Reconnect
										</Button>
									</TooltipTrigger>
									<TooltipContent>
										Link this server to Dokploy again
									</TooltipContent>
								</Tooltip>
							)}
						{(s.status === "ready" || s.status === "suspended") && s.server && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="outline"
										size="sm"
										className="mr-1.5"
										asChild
									>
										<Link
											to="/infrastructure/$serverId"
											params={{ serverId: s.serverId ?? LOCAL_SERVER }}
										>
											Terminal
										</Link>
									</Button>
								</TooltipTrigger>
								<TooltipContent>Open the server terminal</TooltipContent>
							</Tooltip>
						)}
						{!IN_PROGRESS_STATUSES.includes(s.status) && (
							<TerminateServerDialog
								serverId={s.serverId}
								serverName={s.hostname ?? s.cloudServerId}
								onConfirm={onDelete}
							/>
						)}
					</div>
				</div>
			</div>

			{(s.status === "error" || s.status === "ready") && s.errorMessage && (
				<div className="px-4 pb-3 pl-11">
					<AlertBlock type="error">{s.errorMessage}</AlertBlock>
				</div>
			)}
			{s.status === "suspended" && s.suspendedAt && (
				<div className="px-4 pb-3 pl-11">
					<AlertBlock type="error">
						{`Payment failed. The server and all its data will be deleted on ${format(
							addDays(new Date(s.suspendedAt), UNPAID_GRACE_DAYS),
							"MMM d, yyyy",
						)} unless the payment is completed.`}
					</AlertBlock>
				</div>
			)}

			<CollapsibleContent>
				<div className="grid grid-cols-1 gap-x-10 gap-y-0.5 border-t border-border bg-muted/30 px-4 py-3 pl-11 text-[14px] md:grid-cols-2">
					{plan && (
						<>
							<DetailItem label="CPU" value={`${plan.cpus} vCPU`} />
							<DetailItem label="RAM" value={`${plan.memoryGb} GB`} />
							<DetailItem label="Storage" value={`${plan.storageGb} GB NVMe`} />
							<DetailItem label="Price" value={formatPrice(plan.priceCents)} />
						</>
					)}
					{plan && (
						<DetailItem
							label="Transfer included"
							value={`${plan.transferTb} TB / month`}
						/>
					)}
					<DetailItem
						label="Bandwidth used"
						value={`${(s.bandwidthBytes / 1024 ** 3).toFixed(2)} GB`}
					/>
					<DetailItem
						label="Location"
						value={
							<RegionLabel countryCode={s.countryCode} name={regionName} />
						}
					/>
					{vm && <DetailItem label="OS" value={vm.os} />}
					{s.ipAddress && (
						<>
							<DetailItem
								label="Public IP"
								value={s.ipAddress}
								copyValue={s.ipAddress}
							/>
							<DetailItem
								label="SSH"
								value={
									<code className="text-xs">{`ssh root@${s.ipAddress}`}</code>
								}
								copyValue={`ssh root@${s.ipAddress}`}
							/>
						</>
					)}
					{vm?.privateIp && (
						<DetailItem
							label="Private IP"
							value={vm.privateIp}
							copyValue={vm.privateIp}
						/>
					)}
					<DetailItem
						label="Created"
						value={`${format(new Date(s.createdAt), "MMM d, yyyy")} (${formatDistanceToNow(new Date(s.createdAt), { addSuffix: true })})`}
					/>
					{s.server && (
						<DetailItem
							label="Dokploy server"
							value={
								<Link
									to="/infrastructure/$serverId"
									params={{ serverId: s.serverId ?? LOCAL_SERVER }}
									className="hover:underline"
								>
									{s.server.name}
								</Link>
							}
						/>
					)}
				</div>
			</CollapsibleContent>
		</Collapsible>
	);
}

export const ShowCloudServers = () => {
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const { checkout } = useSearch({ strict: false });
	const utils = api.useUtils();

	// The server only shows up once Stripe's webhook lands, which can be after the redirect back from checkout.
	const [justPaid, setJustPaid] = useState(false);

	const { data: servers, isLoading } = api.cloudServer.list.useQuery(
		undefined,
		{
			refetchInterval: (query) =>
				justPaid ||
				query.state.data?.some((s) => IN_PROGRESS_STATUSES.includes(s.status))
					? 5000
					: false,
		},
	);

	const { data: plans } = api.cloudServer.getPlans.useQuery(undefined, {
		enabled: !!servers?.length,
	});
	const { data: creditCents } = api.cloudServer.creditBalance.useQuery();

	useEffect(() => {
		if (!checkout) return;
		if (checkout === "success") {
			setJustPaid(true);
			toast.success(
				"Payment received! Your server is being provisioned, this takes ~5 minutes.",
			);
		} else if (checkout === "cancelled") {
			toast.info("Checkout cancelled. No charge was made.");
		}
		navigate({
			to: "/settings/$section",
			params: { section: "cloud-servers" },
			search: {},
			replace: true,
		});
	}, [checkout, navigate]);

	const customerPortal = api.stripe.createCustomerPortalSession.useMutation({
		onSuccess: ({ url }) => {
			if (url) window.location.href = url;
		},
		onError: (err) => toast.error(err.message),
	});

	const reconnect = api.cloudServer.reconnect.useMutation({
		onSuccess: () => {
			toast.success("Server reconnected successfully.");
			utils.cloudServer.list.invalidate();
		},
		onError: (err) => toast.error(err.message),
	});

	const deleteServer = api.cloudServer.delete.useMutation({
		onSuccess: () => {
			toast.success("Server is being terminated.");
			utils.cloudServer.list.invalidate();
			utils.cloudServer.creditBalance.invalidate();
		},
		onError: (err) => toast.error(err.message),
	});

	if (isLoading) return <ListLoader rows={2} />;

	if (!servers?.length) {
		return (
			<StackedCard title="Cloud servers" className="p-0">
				<EmptyState
					icon={Server}
					title="No cloud servers yet"
					description="Order one and we'll provision and set it up for you. Billed separately from your plan."
					action={<OrderServerDialog />}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex w-full flex-col gap-3">
			<ListToolbar count={servers.length} noun="cloud server">
				<OrderServerDialog />
			</ListToolbar>
			<RowList>
				{servers.map((s) => (
					<CloudServerRow
						key={s.cloudServerId}
						server={s}
						plan={plans?.find((p) => p.id === s.plan)}
						onReconnect={() =>
							reconnect.mutate({ cloudServerId: s.cloudServerId })
						}
						isReconnecting={reconnect.isPending}
						onDelete={() =>
							deleteServer.mutate({
								cloudServerId: s.cloudServerId,
							})
						}
						onUpdatePayment={() => customerPortal.mutate()}
						isOpeningPortal={customerPortal.isPending}
					/>
				))}
			</RowList>
			<p className="text-xs text-muted-foreground">
				Billed separately from your plan.
				{!!creditCents &&
					` Credit balance $${(creditCents / 100).toFixed(2)}, applied to your next invoice.`}
			</p>
		</div>
	);
};
