import { Link } from "@tanstack/react-router";
import { CheckIcon, Loader2 } from "lucide-react";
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
		<section className="flex flex-col gap-10">
			<ScreenHeading eyebrow="Dokploy Cloud" title="Setting up your server.">
				{record
					? `${record.hostname} · about a minute.`
					: "Confirming your payment."}
			</ScreenHeading>

			{status === "error" ? (
				<div className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-5 text-sm">
					<span className="font-medium">The server could not be set up.</span>
					<span className="text-muted-foreground">
						Open{" "}
						<Link
							to="/settings/$section"
							params={{ section: "cloud-servers" }}
							className="underline underline-offset-4"
						>
							Cloud Servers
						</Link>{" "}
						to retry, or contact support.
					</span>
				</div>
			) : (
				<div className="flex flex-col gap-4 rounded-xl border p-5">
					<div className="h-1.5 overflow-hidden rounded-full bg-muted">
						<div
							className="h-full rounded-full bg-emerald-500 transition-all duration-700"
							style={{
								width: `${status === "ready" ? 100 : ((current + 0.5) / STEPS.length) * 100}%`,
							}}
						/>
					</div>
					<ol className="flex flex-col gap-1">
						{STEPS.map((step, index) => {
							const done = index < current || status === "ready";
							const active = index === current && status !== "ready";
							return (
								<li
									key={step.status}
									className={cn(
										"flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm",
										active && "bg-emerald-500/10 font-medium",
										!done && !active && "text-muted-foreground",
									)}
								>
									<span
										className={cn(
											"flex size-6 shrink-0 items-center justify-center rounded-full border text-xs",
											done && "border-emerald-500 bg-emerald-500 text-white",
											active && "border-emerald-500 text-emerald-600",
										)}
									>
										{done ? (
											<CheckIcon className="size-3.5" />
										) : active ? (
											<Loader2 className="size-3.5 animate-spin" />
										) : (
											index + 1
										)}
									</span>
									{step.label}
								</li>
							);
						})}
					</ol>
				</div>
			)}
		</section>
	);
};
