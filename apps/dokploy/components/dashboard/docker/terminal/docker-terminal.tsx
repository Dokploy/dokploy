import { AttachAddon } from "@xterm/addon-attach";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Info, Loader2 } from "lucide-react";
import { useTheme } from "next-themes";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { FitAddon } from "xterm-addon-fit";
import { AlertBlock } from "@/components/shared/alert-block";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { fixMacOsAltKeys } from "@/lib/terminal-keyboard";
import { api } from "@/utils/api";
import {
	ContainerLifecycleActions,
	ContainerStatusBadges,
} from "./container-supervision-bar";
import {
	deriveSupervisionState,
	getCrashLoopExpiryDelayMs,
	resolveDefaultTerminalWay,
	type TerminalConnectionWay,
} from "./supervision-utils";

interface Props {
	id: string;
	containerId?: string;
	serverId?: string;
	serviceId?: string;
}

// Sentinel the container-picker modal renders with before a real container
// is selected/auto-selected — never worth opening a connection for.
const PLACEHOLDER_CONTAINER_ID = "select-a-container";

export const DockerTerminal: React.FC<Props> = ({
	id,
	containerId,
	serverId,
	serviceId,
}) => {
	const termRef = useRef<HTMLDivElement>(null);
	const [selectedWay, setSelectedWay] = useState<TerminalConnectionWay | null>(
		null,
	);
	const [reconnectKey, setReconnectKey] = useState(0);
	const { resolvedTheme } = useTheme();
	const hasContainer =
		!!containerId && containerId !== PLACEHOLDER_CONTAINER_ID;

	useEffect(() => {
		setSelectedWay(null);
	}, [containerId]);

	const {
		data: inspectData,
		dataUpdatedAt,
		isPending: inspectPending,
		isError: inspectError,
		refetch,
	} = api.docker.getConfig.useQuery(
		{
			containerId: containerId || "",
			serverId: serverId || undefined,
			serviceId: serviceId || undefined,
		},
		{
			enabled: hasContainer,
			refetchInterval: 15000,
			retry: false,
		},
	);

	const [nowMs, setNowMs] = useState(() => Date.now());

	useEffect(() => {
		if (dataUpdatedAt > 0) {
			setNowMs(dataUpdatedAt);
		}
	}, [dataUpdatedAt]);

	const supervision = useMemo(
		() => deriveSupervisionState(inspectData, nowMs),
		[inspectData, nowMs],
	);

	useEffect(() => {
		const delay = getCrashLoopExpiryDelayMs(supervision, nowMs);
		if (delay === null) return;
		const timer = setTimeout(() => setNowMs(Date.now()), delay + 50);
		return () => clearTimeout(timer);
	}, [supervision, nowMs]);

	const isInspectPending =
		hasContainer &&
		inspectPending &&
		inspectData === undefined &&
		!inspectError;

	const effectiveWay: TerminalConnectionWay | null = isInspectPending
		? selectedWay
		: (selectedWay ?? resolveDefaultTerminalWay(supervision));

	useEffect(() => {
		if (!hasContainer || !containerId || !effectiveWay) {
			return;
		}

		let cancelled = false;
		let term: Terminal | null = null;
		let ws: WebSocket | null = null;
		let resizeObserver: ResizeObserver | null = null;

		// Deferred a frame so React StrictMode's dev-only phantom mount+cleanup
		// (which runs synchronously, before anything paints) never creates a
		// terminal in the first place — dodges a known xterm.js dispose race
		// (xtermjs/xterm.js#5011) where a deferred internal callback outlives
		// term.dispose() and reads renderer state that's already gone.
		const frame = requestAnimationFrame(() => {
			if (cancelled || !termRef.current) return;

			const container = document.getElementById(id);
			if (container) {
				container.innerHTML = "";
			}
			term = new Terminal({
				cursorBlink: true,
				lineHeight: 1.4,
				convertEol: true,
				theme: {
					cursor: resolvedTheme === "light" ? "#000000" : "transparent",
					background: "rgba(0, 0, 0, 0)",
					foreground: "currentColor",
				},
			});
			const addonFit = new FitAddon();
			const clipboardAddon = new ClipboardAddon();
			term.loadAddon(clipboardAddon);
			fixMacOsAltKeys(term);
			term.open(termRef.current);
			term.loadAddon(addonFit);
			addonFit.fit();

			const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
			const attachParam = effectiveWay === "attach" ? "&tail=100" : "";
			const wsUrl = `${protocol}//${window.location.host}/docker-container-terminal?containerId=${containerId}&activeWay=${effectiveWay}${attachParam}&cols=${term.cols}&rows=${term.rows}${serverId ? `&serverId=${serverId}` : ""}${serviceId ? `&serviceId=${serviceId}` : ""}`;

			ws = new WebSocket(wsUrl);
			const addonAttach = new AttachAddon(ws);
			term.loadAddon(addonAttach);

			const sendResize = (cols: number, rows: number) => {
				if (ws && ws.readyState === WebSocket.OPEN) {
					ws.send(JSON.stringify({ type: "resize", cols, rows }));
				}
			};
			term.onResize(({ cols, rows }) => sendResize(cols, rows));

			resizeObserver = new ResizeObserver(() => addonFit.fit());
			resizeObserver.observe(termRef.current);
		});

		return () => {
			cancelled = true;
			cancelAnimationFrame(frame);
			resizeObserver?.disconnect();
			ws?.close();
			term?.dispose();
		};
	}, [
		containerId,
		effectiveWay,
		id,
		reconnectKey,
		hasContainer,
		serverId,
		serviceId,
		resolvedTheme,
	]);

	return (
		<div className="flex flex-col gap-3">
			{hasContainer && (
				<div className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-sm text-muted-foreground">
							Select way to connect to{" "}
							<code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
								{containerId}
							</code>
						</span>
						{supervision && <ContainerStatusBadges supervision={supervision} />}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<Tabs
								value={effectiveWay ?? "bash"}
								onValueChange={(value) =>
									setSelectedWay(value as TerminalConnectionWay)
								}
							>
								<TabsList>
									<TabsTrigger value="bash">Bash</TabsTrigger>
									<TabsTrigger value="sh">/bin/sh</TabsTrigger>
									<TabsTrigger value="attach">Attach</TabsTrigger>
								</TabsList>
							</Tabs>
							{effectiveWay === "attach" && (
								<TooltipProvider delayDuration={0}>
									<Tooltip>
										<TooltipTrigger asChild>
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground"
												aria-label="Attach mode details"
											>
												<Info className="size-4" />
											</Button>
										</TooltipTrigger>
										<TooltipContent side="right">
											Attaches directly to the container&apos;s main process.
											Closing this window only detaches and will not stop the
											container.
										</TooltipContent>
									</Tooltip>
								</TooltipProvider>
							)}
						</div>
						{supervision && containerId && (
							<ContainerLifecycleActions
								containerId={containerId}
								serverId={serverId}
								serviceId={serviceId}
								supervision={supervision}
								onRefetch={refetch}
								onReconnect={() => setReconnectKey((prev) => prev + 1)}
							/>
						)}
					</div>
					{effectiveWay === "attach" && supervision?.openStdin === false && (
						<AlertBlock type="warning">
							This container was started without stdin open (
							<code>stdin_open: true</code>). Output will stream, but typed
							commands won&apos;t be received.
						</AlertBlock>
					)}
				</div>
			)}
			{hasContainer ? (
				<div className="relative w-full h-[420px] rounded-lg border bg-[#fafafa] dark:bg-[#050506] p-2">
					{isInspectPending && !selectedWay ? (
						<div className="flex h-full items-center justify-center text-muted-foreground">
							<Loader2 className="size-5 animate-spin" />
						</div>
					) : (
						<div id={id} ref={termRef} className="h-full" />
					)}
				</div>
			) : (
				<div className="flex h-[420px] w-full items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
					Select a container above to open a terminal. If none are listed, make
					sure the service is deployed and running.
				</div>
			)}
		</div>
	);
};
