import { ChevronRight } from "lucide-react";
import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import {
	EndpointSpecForm,
	HealthCheckForm,
	LabelsForm,
	LogDriverForm,
	ModeForm,
	NetworkForm,
	PlacementForm,
	RestartPolicyForm,
	RollbackConfigForm,
	StopGracePeriodForm,
	UpdateConfigForm,
} from "./swarm-forms";

const menuItems = [
	{
		id: "health-check",
		field: "healthCheckSwarm",
		label: "Health check",
		description: "Command, interval, timeout, start period and retries.",
	},
	{
		id: "restart-policy",
		field: "restartPolicySwarm",
		label: "Restart policy",
		description: "When and how often containers restart.",
	},
	{
		id: "placement",
		field: "placementSwarm",
		label: "Placement",
		description: "Constraints and preferences for the nodes tasks run on.",
	},
	{
		id: "update-config",
		field: "updateConfigSwarm",
		label: "Update config",
		description: "Parallelism, delay, failure action and order of updates.",
	},
	{
		id: "rollback-config",
		field: "rollbackConfigSwarm",
		label: "Rollback config",
		description: "How a failed update rolls back.",
	},
	{
		id: "mode",
		field: "modeSwarm",
		label: "Mode",
		description: "Replicated, global, or a job that runs to completion.",
	},
	{
		id: "network",
		field: "networkSwarm",
		label: "Network",
		description: "Extra networks and aliases.",
	},
	{
		id: "labels",
		field: "labelsSwarm",
		label: "Labels",
		description: "Key-value metadata on the service.",
	},
	{
		id: "stop-grace-period",
		field: "stopGracePeriodSwarm",
		label: "Stop grace period",
		description: "Time to shut down before the container is killed.",
	},
	{
		id: "endpoint-spec",
		field: "endpointSpecSwarm",
		label: "Endpoint spec",
		description: "Virtual IP or DNS round-robin discovery.",
	},
	{
		id: "log-driver",
		field: "logDriverSwarm",
		label: "Log driver",
		description: "Logging driver and rotation options.",
	},
];

interface Props {
	id: string;
	type:
		| "application"
		| "libsql"
		| "mariadb"
		| "mongo"
		| "mysql"
		| "postgres"
		| "redis";
	values?: Record<string, unknown>;
}

export const AddSwarmSettings = ({ id, type, values }: Props) => {
	const [activeMenu, setActiveMenu] = useState<string>();
	const [open, setOpen] = useState(false);
	const active = menuItems.find((item) => item.id === activeMenu);

	return (
		<>
			<div className="overflow-hidden rounded-lg border border-border bg-card">
				{menuItems.map((item) => {
					const value = values?.[item.field];
					const isSet =
						value !== null &&
						value !== undefined &&
						!(Array.isArray(value) && value.length === 0);
					return (
						<button
							key={item.id}
							type="button"
							onClick={() => {
								setActiveMenu(item.id);
								setOpen(true);
							}}
							className="flex w-full items-center gap-3 border-b border-border px-4 py-2.5 text-left last:border-b-0 hover:bg-foreground/5"
						>
							<div className="flex min-w-0 flex-1 flex-col gap-0.5">
								<span className="text-sm">{item.label}</span>
								<span className="truncate text-xs text-muted-foreground">
									{item.description}
								</span>
							</div>
							<span
								className={
									isSet
										? "text-xs text-foreground"
										: "text-xs text-muted-foreground/70"
								}
							>
								{isSet ? "Custom" : "Default"}
							</span>
							<ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
						</button>
					);
				})}
			</div>

			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
					<DialogHeader>
						<DialogTitle>{active?.label}</DialogTitle>
						<DialogDescription>
							Changes apply on the next deploy. Placement and similar changes
							can break logs, monitoring and backups.
						</DialogDescription>
					</DialogHeader>
					{activeMenu === "health-check" && (
						<HealthCheckForm id={id} type={type} />
					)}
					{activeMenu === "restart-policy" && (
						<RestartPolicyForm id={id} type={type} />
					)}
					{activeMenu === "placement" && <PlacementForm id={id} type={type} />}
					{activeMenu === "update-config" && (
						<UpdateConfigForm id={id} type={type} />
					)}
					{activeMenu === "rollback-config" && (
						<RollbackConfigForm id={id} type={type} />
					)}
					{activeMenu === "mode" && <ModeForm id={id} type={type} />}
					{activeMenu === "network" && <NetworkForm id={id} type={type} />}
					{activeMenu === "labels" && <LabelsForm id={id} type={type} />}
					{activeMenu === "stop-grace-period" && (
						<StopGracePeriodForm id={id} type={type} />
					)}
					{activeMenu === "endpoint-spec" && (
						<EndpointSpecForm id={id} type={type} />
					)}
					{activeMenu === "log-driver" && <LogDriverForm id={id} type={type} />}
				</DialogContent>
			</Dialog>
		</>
	);
};
