import copy from "copy-to-clipboard";
import { Check, Copy, Loader2, Search, X } from "lucide-react";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { AnalyzeLogs } from "~/components/dashboard/docker/logs/analyze-logs";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { cn } from "~/lib/utils";
import type { RouterOutputs } from "~/utils/api";
import { type LogLine, parseLogs } from "../../docker/logs/utils";
import { VirtualLogList } from "../../docker/logs/virtual-log-list";

const EXTRA_LOGS_MARKER =
	"===================================EXTRA LOGS============================================";

const useDeploymentLogs = (
	logPath: string | null,
	serverId: string | undefined,
	enabled: boolean,
) => {
	const [data, setData] = useState("");
	const [showExtraLogs, setShowExtraLogs] = useState(false);

	useEffect(() => {
		if (!enabled || !logPath) return;
		setData("");
		const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
		const ws = new WebSocket(
			`${protocol}//${window.location.host}/listen-deployment?logPath=${logPath}${serverId ? `&serverId=${serverId}` : ""}`,
		);
		ws.onmessage = (e) => setData((current) => current + e.data);
		return () => {
			// Closing a socket that is still connecting logs a browser error (StrictMode remounts hit this).
			if (ws.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close();
			else ws.close();
		};
	}, [logPath, serverId, enabled]);

	const logs = useMemo(() => {
		const parsed = parseLogs(data);
		if (!serverId || showExtraLogs) return parsed;
		const markerIndex = parsed.findIndex((log) =>
			log.message.includes(EXTRA_LOGS_MARKER),
		);
		return markerIndex === -1 ? parsed : parsed.slice(0, markerIndex);
	}, [data, serverId, showExtraLogs]);

	return { logs, showExtraLogs, setShowExtraLogs };
};

export const CopyLogsButton = ({ logs }: { logs: LogLine[] }) => {
	const [copied, setCopied] = useState(false);
	return (
		<Button
			variant="ghost"
			size="icon"
			className="size-8 text-muted-foreground"
			aria-label="Copy logs"
			disabled={logs.length === 0}
			onClick={() => {
				const content = logs
					.map(({ timestamp, message }) =>
						`${timestamp?.toISOString() || ""} ${message}`.trim(),
					)
					.join("\n");
				if (copy(content)) {
					setCopied(true);
					setTimeout(() => setCopied(false), 2000);
				}
			}}
		>
			{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
		</Button>
	);
};

const ExtraLogsToggle = ({
	showExtraLogs,
	setShowExtraLogs,
}: ReturnType<typeof useDeploymentLogs>) => (
	<label
		htmlFor="deployment-extra-logs"
		className="mr-2 flex items-center gap-2 text-xs text-muted-foreground"
	>
		<Checkbox
			id="deployment-extra-logs"
			checked={showExtraLogs}
			onCheckedChange={(checked) => setShowExtraLogs(checked === true)}
		/>
		Extra logs
	</label>
);

const LogBody = ({
	logs,
	errorMessage,
	className,
}: {
	logs: LogLine[];
	errorMessage?: string;
	className: string;
}) => (
	<VirtualLogList
		logs={logs.length > 0 ? logs : parseLogs(errorMessage || "")}
		noTimestamp
		className={className}
	>
		<div className="flex h-full items-center justify-center text-muted-foreground">
			<Loader2 className="size-5 animate-spin" />
		</div>
	</VirtualLogList>
);

const STATUS_STYLES: Record<string, string> = {
	done: "bg-green-600/10 dark:bg-green-500/10 text-green-600 dark:text-green-500",
	running: "bg-yellow-500/10 text-yellow-600 dark:text-yellow-500",
	error: "bg-destructive/10 text-destructive",
	cancelled: "bg-accent text-muted-foreground",
};

const STATUS_LABELS: Record<string, string> = {
	done: "Success",
	running: "Building",
	error: "Failed",
	cancelled: "Cancelled",
};

export const DeploymentStatusPill = ({
	status,
}: {
	status?: string | null;
}) => (
	<span
		className={cn(
			"inline-flex h-6 w-[84px] shrink-0 items-center justify-center rounded-md text-[11px] font-medium uppercase tracking-wide",
			STATUS_STYLES[status ?? ""] ?? STATUS_STYLES.cancelled,
		)}
	>
		{STATUS_LABELS[status ?? ""] ?? status}
	</span>
);

export const DeploymentDrawer = ({
	deployment,
	serverId,
	duration,
	open,
	onClose,
}: {
	deployment: RouterOutputs["deployment"]["all"][number];
	serverId?: string;
	duration: string | null;
	open?: boolean;
	onClose: () => void;
}) => {
	const state = useDeploymentLogs(deployment.logPath, serverId, true);
	return (
		<StackedLogsPanel
			open={open}
			title={deployment.title?.trim() || "Deployment"}
			subtitle={
				/^[0-9a-f]{7,40}$/i.test(deployment.description?.trim() ?? "")
					? deployment.description?.trim().slice(0, 7)
					: undefined
			}
			status={<DeploymentStatusPill status={deployment.status} />}
			meta={`${new Date(deployment.createdAt).toLocaleString()}${duration ? ` · ${duration}` : ""}`}
			logs={state.logs}
			errorMessage={deployment.errorMessage || ""}
			toolbar={serverId ? <ExtraLogsToggle {...state} /> : null}
			onClose={onClose}
		/>
	);
};

export const StackedLogsPanel = ({
	logs: allLogs,
	errorMessage,
	toolbar,
	...frame
}: Omit<StackedPanelProps, "children"> & {
	logs: LogLine[];
	errorMessage?: string;
	toolbar?: ReactNode;
}) => {
	const [filter, setFilter] = useState("");
	const term = filter.trim().toLowerCase();
	const logs = term
		? allLogs.filter((log) => log.message.toLowerCase().includes(term))
		: allLogs;
	const inputRef = useRef<HTMLInputElement>(null);
	useEffect(() => inputRef.current?.focus(), []);

	return (
		<StackedPanel {...frame}>
			<div className="flex items-center gap-2">
				<label className="app-field flex h-9 min-w-0 flex-1 items-center gap-2.5 border px-3">
					<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
					<input
						ref={inputRef}
						type="search"
						placeholder="Filter logs"
						value={filter}
						onChange={(e) => setFilter(e.target.value)}
						className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<div className="flex items-center gap-1">
					{toolbar}
					<span className="mr-1 text-xs tabular-nums text-muted-foreground">
						{logs.length} lines
					</span>
					<CopyLogsButton logs={logs} />
					<AnalyzeLogs logs={logs} context="build" />
				</div>
			</div>
			<LogBody
				logs={logs}
				errorMessage={errorMessage}
				className="min-h-0 flex-1 rounded-xl bg-background"
			/>
		</StackedPanel>
	);
};

type StackedPanelProps = {
	open?: boolean;
	title: string;
	subtitle?: string;
	status?: ReactNode;
	meta?: string;
	onClose: () => void;
	children: ReactNode;
};

let openStackedPanels = 0;
export const STACKED_PANEL_CLOSE_MS = 250;

/** A dialog that shows stacked panels has to hold them itself: outside of it they sit behind it and can't get focus. */
export const StackedPanelHost = createContext<HTMLElement | null>(null);

const hostedPanels: (() => void)[] = [];

/** For the dialog holding the panels: a press outside closes the top one first. Returns false when there was none. */
export const closeTopStackedPanel = () => {
	const close = hostedPanels.at(-1);
	close?.();
	return !!close;
};

const findServicePanel = () =>
	document.querySelector<HTMLElement>('[aria-label="Service details"]');

const measureFrame = () => {
	const panel = findServicePanel();
	if (!panel) return null;
	const { top, width } = panel.getBoundingClientRect();
	const { borderTopWidth, borderLeftWidth, borderTopLeftRadius } =
		getComputedStyle(panel);
	return {
		top,
		// The panel may still be sliding in from the right, so its left can't be trusted.
		left: window.innerWidth - width,
		borderTopWidth,
		borderLeftWidth,
		borderTopLeftRadius,
	};
};

export const StackedPanel = ({
	title,
	subtitle,
	status,
	meta,
	open,
	onClose,
	children,
}: StackedPanelProps) => {
	const [localClosing, setClosing] = useState(false);
	const closing = open === undefined ? localClosing : !open;
	const close = () => {
		if (closing) return;
		if (open) return onClose();
		setClosing(true);
		if (openStackedPanels === 1) delete document.body.dataset.drawerStacked;
		setTimeout(onClose, STACKED_PANEL_CLOSE_MS);
	};
	const host = useContext(StackedPanelHost);
	const [frame, setFrame] = useState(measureFrame);
	const ref = useRef<HTMLElement>(null);
	const closeRef = useRef(close);
	closeRef.current = close;

	useEffect(() => {
		if (!host) return;
		const closePanel = () => closeRef.current();
		hostedPanels.push(closePanel);
		return () => {
			hostedPanels.splice(hostedPanels.indexOf(closePanel), 1);
		};
	}, [host]);

	useEffect(() => {
		const opener = document.activeElement as HTMLElement | null;
		ref.current?.focus({ preventScroll: true });
		// Focus would fall to body on unmount, where the panel underneath never receives Escape.
		return () => opener?.focus({ preventScroll: true });
	}, []);

	useLayoutEffect(() => {
		const panel = findServicePanel();
		if (!panel) return;
		const measure = () => setFrame(measureFrame());
		const observer = new ResizeObserver(measure);
		observer.observe(panel);
		window.addEventListener("resize", measure);
		openStackedPanels++;
		document.body.dataset.drawerStacked = "";
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
			openStackedPanels--;
			if (openStackedPanels === 0) delete document.body.dataset.drawerStacked;
		};
	}, []);

	return createPortal(
		<aside
			ref={ref}
			tabIndex={-1}
			aria-label={title}
			data-stacked-panel
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				if (!e.currentTarget.contains(e.target as Node)) return;
				// The drawer is portaled from inside the service panel, so React would bubble Escape up and close the panel too.
				e.stopPropagation();
				close();
			}}
			style={frame ?? undefined}
			className={cn(
				"fixed right-0 bottom-0 z-40 flex transition-none flex-col rounded-tl-xl outline-none border-t border-l border-border bg-background motion-reduce:animate-none",
				closing
					? "animate-out slide-out-to-right-full duration-250 ease-[cubic-bezier(0.4,0,1,1)] fill-mode-forwards"
					: "animate-in slide-in-from-right-full duration-350 ease-[cubic-bezier(0.22,1,0.36,1)]",
				!frame &&
					(host ? "inset-0" : "top-14 w-[min(1080px,calc(100vw-96px))]"),
			)}
		>
			<div className="flex items-center gap-3 border-b border-border px-4 pt-5 pb-4 sm:px-6">
				<span className="min-w-0 truncate text-lg font-medium" title={title}>
					{title}
				</span>
				{subtitle && (
					<span className="shrink-0 text-sm text-muted-foreground">
						{subtitle}
					</span>
				)}
				{status}
				{meta && (
					<span className="ml-auto flex h-8 shrink-0 items-center rounded-lg bg-foreground/[0.06] px-3 text-xs text-muted-foreground max-sm:hidden">
						{meta}
					</span>
				)}
				<Button
					variant="outline"
					size="icon"
					className={meta ? "max-sm:ml-auto" : "ml-auto"}
					aria-label="Close"
					onClick={close}
				>
					<X className="size-4" />
				</Button>
			</div>
			<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
				{children}
			</div>
		</aside>,
		host ?? document.body,
	);
};

interface Props {
	logPath: string | null;
	open: boolean;
	onClose: () => void;
	serverId?: string;
	errorMessage?: string;
}

export const ShowDeployment = ({
	logPath,
	open,
	onClose,
	serverId,
	errorMessage,
}: Props) => {
	const state = useDeploymentLogs(logPath, serverId, open);
	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent className="sm:max-w-5xl">
				<DialogHeader className="flex-row items-center justify-between gap-2 pr-10">
					<DialogTitle>Deployment logs</DialogTitle>
					<div className="flex items-center gap-1">
						{serverId && <ExtraLogsToggle {...state} />}
						<span className="mr-1 text-xs tabular-nums text-muted-foreground">
							{state.logs.length} lines
						</span>
						<CopyLogsButton logs={state.logs} />
						<AnalyzeLogs logs={state.logs} context="build" />
					</div>
				</DialogHeader>
				<LogBody
					logs={state.logs}
					errorMessage={errorMessage}
					className="h-[640px] bg-(--field)"
				/>
			</DialogContent>
		</Dialog>
	);
};
