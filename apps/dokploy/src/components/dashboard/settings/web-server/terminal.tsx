import { Terminal as XTerm } from "@xterm/xterm";
import type React from "react";
import { useEffect, useRef } from "react";
import { FitAddon } from "xterm-addon-fit";
import "@xterm/xterm/css/xterm.css";
import { AttachAddon } from "@xterm/addon-attach";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { TerminalWindow } from "~/components/shared/terminal-window";
import { fixMacOsAltKeys } from "~/lib/terminal-keyboard";
import { terminalOptions } from "~/lib/terminal-theme";
import { getLocalServerData } from "./local-server-config";

interface Props {
	id: string;
	serverId: string;
	title?: string;
}

export const Terminal: React.FC<Props> = ({ id, serverId, title }) => {
	const termRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let cancelled = false;
		let term: XTerm | null = null;
		let ws: WebSocket | null = null;
		let resizeObserver: ResizeObserver | null = null;

		const frame = requestAnimationFrame(() => {
			if (cancelled) return;

			const container = document.getElementById(id);
			if (container) {
				container.innerHTML = "";
			}
			term = new XTerm(terminalOptions);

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

			const urlParams = new URLSearchParams();
			urlParams.set("serverId", serverId);
			urlParams.set("cols", term.cols.toString());
			urlParams.set("rows", term.rows.toString());

			if (serverId === "local") {
				const { port, username } = getLocalServerData();
				urlParams.set("port", port.toString());
				urlParams.set("username", username);
			}

			const wsUrl = `${protocol}//${window.location.host}/terminal?${urlParams}`;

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
	}, [id, serverId]);

	return (
		<TerminalWindow className="h-full w-full" title={title ?? "ssh"}>
			<div id={id} ref={termRef} className="h-full w-full" />
		</TerminalWindow>
	);
};
