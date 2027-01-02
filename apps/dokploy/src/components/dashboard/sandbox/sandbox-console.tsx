import { Eraser, Loader2, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

type Line = {
	kind: "cmd" | "stdout" | "stderr" | "exit" | "error" | "info";
	text: string;
};

type ServerMessage =
	| { type: "ready"; sandboxId: string }
	| { type: "stdout"; data: string }
	| { type: "stderr"; data: string }
	| { type: "exit"; exitCode: number; timedOut: boolean }
	| { type: "error"; message: string };

interface Props {
	sandboxId: string;
	enabled: boolean;
	workdir: string;
}

const lineClass: Record<Line["kind"], string> = {
	cmd: "text-foreground font-semibold",
	stdout: "text-foreground",
	stderr: "text-orange-500",
	exit: "text-muted-foreground/70 italic",
	error: "text-destructive",
	info: "text-muted-foreground",
};

export const SandboxConsole = ({ sandboxId, enabled, workdir }: Props) => {
	const [lines, setLines] = useState<Line[]>([]);
	const [command, setCommand] = useState("");
	const [running, setRunning] = useState(false);
	const [connected, setConnected] = useState(false);
	const wsRef = useRef<WebSocket | null>(null);
	const outputRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const append = useCallback((line: Line) => {
		setLines((prev) => {
			const last = prev[prev.length - 1];
			if (
				last &&
				(line.kind === "stdout" || line.kind === "stderr") &&
				last.kind === line.kind &&
				!last.text.endsWith("\n")
			) {
				return [...prev.slice(0, -1), { ...last, text: last.text + line.text }];
			}
			return [...prev, line];
		});
	}, []);

	useEffect(() => {
		if (!enabled) return;
		const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
		const ws = new WebSocket(
			`${protocol}//${window.location.host}/sandbox-exec?sandboxId=${sandboxId}`,
		);
		wsRef.current = ws;
		ws.onopen = () => {
			setConnected(true);
			inputRef.current?.focus();
		};
		ws.onclose = (event) => {
			setConnected(false);
			setRunning(false);
			if (event.code >= 4000) {
				append({ kind: "error", text: event.reason || "Connection closed" });
			}
		};
		ws.onmessage = (event) => {
			let message: ServerMessage;
			try {
				message = JSON.parse(event.data);
			} catch {
				return;
			}
			if (message.type === "stdout")
				append({ kind: "stdout", text: message.data });
			else if (message.type === "stderr")
				append({ kind: "stderr", text: message.data });
			else if (message.type === "exit") {
				append({
					kind: "exit",
					text: message.timedOut
						? `[timed out, exit code ${message.exitCode}]`
						: `[exit code ${message.exitCode}]`,
				});
				setRunning(false);
			} else if (message.type === "error") {
				append({ kind: "error", text: message.message });
				setRunning(false);
			}
		};
		return () => {
			ws.close();
			wsRef.current = null;
		};
	}, [sandboxId, enabled, append]);

	useEffect(() => {
		outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
	}, [lines]);

	const run = () => {
		const cmd = command.trim();
		const ws = wsRef.current;
		if (!cmd || !ws || ws.readyState !== WebSocket.OPEN || running) return;
		append({ kind: "cmd", text: `$ ${cmd}` });
		setRunning(true);
		setCommand("");
		ws.send(JSON.stringify({ type: "exec", cmd }));
	};

	return (
		<div className="flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background">
			<div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
				<span className="text-xs font-medium">Console</span>
				<span
					className={cn(
						"size-1.5 rounded-full",
						connected
							? "bg-green-600 dark:bg-green-500"
							: "bg-muted-foreground/70",
					)}
				/>
				<span className="text-xs text-muted-foreground">
					{enabled
						? connected
							? "connected"
							: "connecting…"
						: "sandbox is not running"}
				</span>
				<Button
					variant="outline"
					size="icon-sm"
					className="ml-auto text-muted-foreground"
					aria-label="Clear"
					onClick={() => setLines([])}
					disabled={lines.length === 0}
				>
					<Eraser className="size-3.5" />
				</Button>
			</div>
			<div
				ref={outputRef}
				className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-xs"
			>
				{lines.length === 0 ? (
					<span className="text-muted-foreground/70">
						Commands run with sh -c in {workdir}
					</span>
				) : (
					lines.map((line, index) => (
						<div key={index} className={lineClass[line.kind]}>
							{line.text}
						</div>
					))
				)}
			</div>
			<form
				className="flex items-center gap-2 border-t border-border px-3 py-2"
				onSubmit={(event) => {
					event.preventDefault();
					run();
				}}
			>
				<span className="font-mono text-xs text-muted-foreground/70">$</span>
				<input
					ref={inputRef}
					value={command}
					onChange={(event) => setCommand(event.target.value)}
					placeholder="echo hello"
					className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/70 disabled:opacity-50"
					disabled={!enabled || !connected}
					autoComplete="off"
				/>
				<Button
					type="submit"
					size="sm"
					variant="outline"
					disabled={!enabled || !connected || running || !command.trim()}
				>
					{running ? (
						<Loader2 className="size-3.5 animate-spin" />
					) : (
						<Play className="size-3.5" />
					)}
					Run
				</Button>
			</form>
		</div>
	);
};
