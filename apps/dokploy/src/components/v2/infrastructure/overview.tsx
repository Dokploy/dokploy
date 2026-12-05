import { format } from "date-fns";
import {
	ServerServicesList,
	useServerServices,
} from "~/components/dashboard/settings/servers/server-services-list";
import { cn } from "~/lib/utils";
import type { RouterOutputs } from "~/utils/api";
import { api } from "~/utils/api";

type Server = RouterOutputs["server"]["all"][number];

interface Tile {
	label: string;
	value: string;
	note?: string;
	dot?: string;
}

const Tiles = ({ tiles }: { tiles: Tile[] }) => (
	<div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] border border-v2-line-2 bg-v2-surface">
		{tiles.map((tile) => (
			<div
				key={tile.label}
				className="flex flex-col gap-2 border-r border-v2-line px-5 py-[18px]"
			>
				<span className="v2-label">{tile.label}</span>
				<span className="flex items-center gap-2 truncate text-[22px] font-medium tracking-[-0.02em]">
					{tile.dot && (
						<span
							aria-hidden
							className={cn("size-2 flex-none rounded-full", tile.dot)}
						/>
					)}
					{tile.value}
				</span>
				<span className="text-xs text-v2-muted">{tile.note}</span>
			</div>
		))}
	</div>
);

export const LocalOverview = () => {
	const { data: ip } = api.settings.getIp.useQuery();
	const { data: version } = api.settings.getDokployVersion.useQuery();

	return (
		<Tiles
			tiles={[
				{ label: "Status", value: "Online", dot: "bg-v2-ok" },
				{ label: "Server IP", value: ip || "—" },
				{ label: "Version", value: version ? `v${version}` : "—" },
				{ label: "Role", value: "Local", note: "Runs the Dokploy panel" },
			]}
		/>
	);
};

export const RemoteOverview = ({ server }: { server: Server }) => {
	const isActive = server.serverStatus === "active";
	const { services, isLoading, deletingId, deleteService } = useServerServices(
		server.serverId,
		true,
	);

	return (
		<div className="flex flex-col gap-[22px]">
			<Tiles
				tiles={[
					{
						label: "Status",
						value: isActive ? "Active" : "Inactive",
						dot: isActive ? "bg-v2-ok" : "bg-v2-err",
					},
					{
						label: "Type",
						value: server.serverType === "build" ? "Build" : "Deploy",
					},
					{
						label: "Address",
						value: server.ipAddress,
						note: `Port ${server.port} · ${server.username}`,
					},
					{
						label: "SSH Key",
						value: server.sshKeyId ? "Yes" : "No",
						note: server.sshKeyId ? undefined : "Required to connect",
					},
					{
						label: "Services",
						value: String(server.totalSum),
						note: `Created ${format(new Date(server.createdAt), "PP")}`,
					},
				]}
			/>
			<section className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
					<h2 className="m-0 text-base font-semibold">Services</h2>
					<span className="text-[13px] text-v2-muted">
						Deployed on this server
					</span>
				</div>
				{isLoading ? null : services?.length ? (
					<ServerServicesList
						services={services}
						deletingId={deletingId}
						onDelete={deleteService}
					/>
				) : (
					<div className="flex flex-col items-start gap-3 border border-dashed border-v2-border p-8">
						<span className="text-[15px] font-semibold">
							No services on {server.name}
						</span>
						<span className="max-w-[560px] text-[13px] leading-relaxed text-v2-muted">
							Pick this server when you create an application, compose or
							database to deploy it here.
						</span>
					</div>
				)}
			</section>
		</div>
	);
};
