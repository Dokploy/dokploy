import { Terminal } from "@xterm/xterm";
import { SquareTerminal } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { FitAddon } from "xterm-addon-fit";
import { EmptyState } from "~/components/shared/list-states";
import "@xterm/xterm/css/xterm.css";
import { AttachAddon } from "@xterm/addon-attach";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import {
	TerminalShellSwitch,
	TerminalWindow,
} from "~/components/shared/terminal-window";
import { watchBashStartup } from "~/lib/container-shell";
import { fixMacOsAltKeys } from "~/lib/terminal-keyboard";
import { terminalOptions } from "~/lib/terminal-theme";

interface Props {
	id: string;
	containerId?: string;
	serverId?: string;
	serviceId?: string;
}

// Sentinel the container-picker modal renders with before a real container
// is selected/auto-selected — never worth opening a connection for.
const PLACEHOLDER_CONTAINER_ID = "select-a-container";

export const DockerTerminal: React.FC<Props> = (props) => (
	<ContainerTerminal key={props.containerId} {...props} />
);

const ContainerTerminal: React.FC<Props> = ({
	id,
	containerId,
	serverId,
	serviceId,
}) => {
	const termRef = useRef(null);
	const [selection, setSelection] = React.useState<"bash" | "sh" | null>(null);
	const activeWay = selection ?? "bash";
	useEffect(() => {
		if (!containerId || containerId === PLACEHOLDER_CONTAINER_ID) {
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
			if (cancelled) return;

			const container = document.getElementById(id);
			if (container) {
				container.innerHTML = "";
			}
			term = new Terminal(terminalOptions);
			const addonFit = new FitAddon();
			const clipboardAddon = new ClipboardAddon();
			term.loadAddon(clipboardAddon);
			fixMacOsAltKeys(term);
			// @ts-expect-error
			term.open(termRef.current);
			term.loadAddon(addonFit);
			addonFit.fit();
			term.focus();

			const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
			const wsUrl = `${protocol}//${window.location.host}/docker-container-terminal?containerId=${containerId}&activeWay=${activeWay}&cols=${term.cols}&rows=${term.rows}${serverId ? `&serverId=${serverId}` : ""}${serviceId ? `&serviceId=${serviceId}` : ""}`;

			ws = new WebSocket(wsUrl);
			if (selection === null) {
				watchBashStartup(ws, () => {
					if (!cancelled) setSelection("sh");
				});
			}
			const addonAttach = new AttachAddon(ws);
			term.loadAddon(addonAttach);

			const sendResize = (cols: number, rows: number) => {
				if (ws && ws.readyState === WebSocket.OPEN) {
					ws.send(JSON.stringify({ type: "resize", cols, rows }));
				}
			};
			term.onResize(({ cols, rows }) => sendResize(cols, rows));

			resizeObserver = new ResizeObserver(() => addonFit.fit());
			if (termRef.current) {
				resizeObserver.observe(termRef.current);
			}
		});

		return () => {
			cancelled = true;
			cancelAnimationFrame(frame);
			resizeObserver?.disconnect();
			ws?.close();
			term?.dispose();
		};
	}, [containerId, activeWay, id, selection, serverId, serviceId]);

	const hasContainer =
		!!containerId && containerId !== PLACEHOLDER_CONTAINER_ID;

	return hasContainer ? (
		<TerminalWindow
			className="mt-4 h-[460px]"
			title={
				<>
					<span className="text-zinc-200">{containerId.slice(0, 12)}</span>
					<span className="text-zinc-600"> — </span>
					{activeWay === "bash" ? "bash" : "/bin/sh"}
				</>
			}
			actions={
				<TerminalShellSwitch<"bash" | "sh">
					value={activeWay}
					onChange={(shell) => {
						if (shell !== activeWay) setSelection(shell);
					}}
					options={[
						{ value: "bash", label: "bash" },
						{ value: "sh", label: "sh" },
					]}
				/>
			}
		>
			<div id={id} ref={termRef} className="h-full" />
		</TerminalWindow>
	) : (
		<EmptyState
			icon={SquareTerminal}
			title="Pick a container"
			description="Choose one above to open a shell. If none are listed, deploy the service first."
			className="h-[420px] justify-center"
		/>
	);
};
