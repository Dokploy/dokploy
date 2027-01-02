import { Link } from "@tanstack/react-router";
import { CheckCircle2, CircleIcon, Loader2, XCircle } from "lucide-react";
import { useEffect } from "react";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ScreenHeading } from "./screen-heading";
import { trackOnboarding } from "./track";

const STEPS = [
	{ status: "paid", label: "Payment confirmed" },
	{ status: "provisioning", label: "Creating the server" },
	{ status: "configuring", label: "Installing Dokploy" },
	{ status: "ready", label: "Server ready" },
];

interface Props {
	onReady: () => void;
}

export const CloudServerScreen = ({ onReady }: Props) => {
	const { data: cloudServers } = api.cloudServer.list.useQuery(undefined, {
		refetchInterval: 3000,
	});
	const record = cloudServers?.[0];
	const status = record ? record.status : "pending";
	const found = STEPS.findIndex((step) => step.status === status);
	const current = !record ? 0 : found === -1 ? 2 : found;

	useEffect(() => {
		if (status === "ready") {
			trackOnboarding("cloud_server_ready");
			onReady();
		}
	}, [status]);

	return (
		<section className="flex flex-col gap-5">
			<ScreenHeading title="Setting up your server">
				{record ? `${record.hostname} · about a minute` : undefined}
			</ScreenHeading>

			{status === "error" ? (
				<div
					role="alert"
					className="flex flex-col gap-1 rounded-lg border border-border bg-destructive/[0.06] px-3.5 py-3"
				>
					<span className="flex items-center gap-2 text-[13px] font-medium">
						<XCircle className="size-4 shrink-0 text-destructive" />
						Setup failed
					</span>
					<span className="text-xs text-muted-foreground">
						Open{" "}
						<Link
							to="/settings/$section"
							params={{ section: "cloud-servers" }}
							className="text-foreground underline underline-offset-4"
						>
							Cloud Servers
						</Link>{" "}
						to retry.
					</span>
				</div>
			) : (
				<div
					className="flex flex-col overflow-hidden rounded-lg border border-border"
					aria-live="polite"
				>
					<div className="h-1 bg-border">
						<div
							className="h-full bg-green-600 dark:bg-green-500 transition-all duration-700"
							style={{
								width: `${status === "ready" ? 100 : ((current + 0.5) / STEPS.length) * 100}%`,
							}}
						/>
					</div>
					<ul className="flex flex-col gap-2.5 px-3.5 py-3">
						{STEPS.map((step, index) => {
							const done = index < current || status === "ready";
							const active = index === current && status !== "ready";
							return (
								<li
									key={step.status}
									className={cn(
										"flex items-center gap-2.5 text-[13px]",
										!done && !active && "text-muted-foreground/70",
									)}
								>
									{done ? (
										<CheckCircle2 className="size-4 shrink-0 text-green-600 dark:text-green-500" />
									) : active ? (
										<Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
									) : (
										<CircleIcon className="size-4 shrink-0 text-border" />
									)}
									{step.label}
								</li>
							);
						})}
					</ul>
				</div>
			)}
		</section>
	);
};
