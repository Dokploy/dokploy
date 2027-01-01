import {
	Cpu,
	FileIcon,
	FolderIcon,
	HardDrive,
	Loader,
	MemoryStick,
} from "lucide-react";
import { useEffect, useState } from "react";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import { cn } from "~/lib/utils";
import { HEADER_HEIGHT, USAGE_HEIGHT, VOLUME_HEIGHT } from "./canvas-layout";
import { ServiceIcon } from "./service-badge";
import { getServiceState } from "./service-status";
import type { CanvasService } from "./services";
import type { ServiceUsage } from "./use-service-usage";

export interface ServiceCardBodyProps {
	service: CanvasService;
	selected?: boolean;
	usage?: ServiceUsage;
	canSeeUsage: boolean;
	loadingUsage: boolean;
	/** Read out after the status, for what is only drawn. */
	note?: string;
	onOpen: (tab?: string) => void;
}

const VOLUME_KINDS = {
	volume: { icon: HardDrive, one: "Volume", many: "volumes" },
	bind: { icon: FolderIcon, one: "Folder", many: "folders" },
	file: { icon: FileIcon, one: "File", many: "files" },
};

const ROW =
	"flex w-full flex-none items-center gap-2.5 border-t border-(--state)/15 px-3.5 text-left text-xs text-muted-foreground outline-none transition-colors last:rounded-b-xl hover:bg-(--state)/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

const formatSize = (bytes: number, base: 1000 | 1024) => {
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit = 0;
	while (value >= base && unit < units.length - 1) {
		value /= base;
		unit++;
	}
	const decimals = unit >= units.indexOf("GB") ? 2 : value < 10 ? 1 : 0;
	return `${Number(value.toFixed(decimals))} ${units[unit]}`;
};

const formatCpu = (percent: number) =>
	`${Number(percent.toFixed(percent < 10 ? 1 : 0))}%`;

export const ServiceCardBody = ({
	service,
	selected,
	usage,
	canSeeUsage,
	loadingUsage,
	note,
	onOpen,
}: ServiceCardBodyProps) => {
	const state = getServiceState(service.status);
	const kind = SERVICE_TYPE_OPTIONS.find(
		(o) => o.value === service.type,
	)?.label;

	return (
		<div
			data-selected={selected}
			data-busy={state.busy}
			className={cn(
				"app-node relative flex w-full flex-col rounded-xl",
				state.color,
			)}
		>
			<button
				type="button"
				aria-pressed={selected}
				title={[
					service.name,
					kind,
					service.domain,
					service.serverName && `Server: ${service.serverName}`,
				]
					.filter(Boolean)
					.join("\n")}
				onClick={() => onOpen()}
				style={{ height: HEADER_HEIGHT }}
				className="flex w-full flex-none items-center gap-2.5 rounded-t-xl px-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
			>
				<ServiceIcon service={service} className="size-5 flex-none" />
				<span className="min-w-0 flex-1 truncate text-sm font-semibold">
					{service.name}
				</span>
				<span className="flex flex-none items-center gap-1.5 text-xs font-medium text-(--state) transition-colors duration-500">
					{state.busy ? (
						<Loader
							aria-hidden
							className="size-3.5 animate-spin motion-reduce:animate-none"
						/>
					) : (
						<span aria-hidden className="size-2 rounded-full bg-current" />
					)}
					{service.status === "running" && service.buildStartedAt ? (
						<BuildTime startedAt={service.buildStartedAt} />
					) : (
						state.label
					)}
				</span>
				{note && <span className="sr-only">{note}</span>}
			</button>
			<UsageRow
				service={service}
				usage={usage}
				canSeeUsage={canSeeUsage}
				loadingUsage={loadingUsage}
				onOpen={onOpen}
			/>
			<VolumeRow service={service} usage={usage} onOpen={onOpen} />
		</div>
	);
};

const UsageRow = ({
	service,
	usage,
	canSeeUsage,
	loadingUsage,
	onOpen,
}: Pick<
	ServiceCardBodyProps,
	"service" | "usage" | "canSeeUsage" | "loadingUsage" | "onOpen"
>) => {
	const hasUsage = usage?.memUsed !== undefined && usage.cpu !== undefined;
	const isOff = service.status === "idle" || !service.status;

	return (
		<button
			type="button"
			disabled={!canSeeUsage}
			title={canSeeUsage ? "Open monitoring" : undefined}
			onClick={() => onOpen("monitoring")}
			style={{ height: USAGE_HEIGHT }}
			className={cn(ROW, "disabled:pointer-events-none")}
		>
			{hasUsage || isOff || loadingUsage ? (
				<>
					<Metric
						icon={MemoryStick}
						label="RAM"
						value={hasUsage ? formatSize(usage.memUsed!, 1024) : "–"}
					/>
					<Metric
						icon={Cpu}
						label="CPU"
						value={hasUsage ? formatCpu(usage.cpu!) : "–"}
					/>
				</>
			) : (
				<>
					<span className="flex w-5 flex-none justify-center">
						<Cpu aria-hidden className="size-3.5" />
					</span>
					No monitoring data
				</>
			)}
		</button>
	);
};

const Metric = ({
	icon: Icon,
	label,
	value,
}: {
	icon: typeof Cpu;
	label: string;
	value: string;
}) => (
	<span className="group/metric flex flex-none items-center gap-1.5 last:ml-auto">
		<span className="flex flex-none justify-center group-first/metric:mr-1 group-first/metric:w-5">
			<Icon aria-hidden className="size-3.5" />
		</span>
		{label}
		<span className="font-medium text-foreground tabular-nums">{value}</span>
	</span>
);

const VolumeRow = ({
	service,
	usage,
	onOpen,
}: {
	service: CanvasService;
	usage?: ServiceUsage;
	onOpen: (tab?: string) => void;
}) => {
	const size = usage?.volumeSize;
	const type = usage?.volumeCount ? "volume" : service.volumes[0]?.type;
	if (!type) return null;
	const kind = VOLUME_KINDS[type];
	const count = Math.max(
		new Set(service.volumes.filter((v) => v.type === type).map((v) => v.name))
			.size,
		usage?.volumeCount ?? 0,
	);

	return (
		<button
			type="button"
			title={
				service.volumes.map((v) => `${v.name} → ${v.mountPath}`).join("\n") ||
				undefined
			}
			onClick={() => onOpen("volumes")}
			style={{ height: VOLUME_HEIGHT }}
			className={ROW}
		>
			<span className="flex w-5 flex-none justify-center">
				<kind.icon aria-hidden className="size-3.5" />
			</span>
			{count > 1 ? `${count} ${kind.many}` : kind.one}
			{size !== undefined && (
				<span className="ml-auto font-medium text-foreground tabular-nums">
					{formatSize(size, 1000)}
				</span>
			)}
		</button>
	);
};

const BuildTime = ({ startedAt }: { startedAt: string }) => {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	// The server's clock can be ahead of this one.
	const seconds = Math.max(
		0,
		Math.floor((now - new Date(startedAt).getTime()) / 1000),
	);
	const pad = (value: number) => String(value).padStart(2, "0");
	return (
		<span className="tabular-nums">
			<span className="sr-only">Building </span>
			{pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}
		</span>
	);
};
