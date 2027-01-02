// Docker may split the startup error across PTY or SSH messages. Stop
// inspecting output after the first line so later commands cannot trigger a retry.
export function watchBashStartup(socket: WebSocket, onMissing: () => void) {
	let output = "";
	const onMessage = (event: MessageEvent) => {
		output += event.data;
		if (
			/^(?:OCI runtime exec failed: .*?)?exec: "bash": executable file not found in \$PATH/.test(
				output,
			)
		) {
			socket.removeEventListener("message", onMessage);
			event.stopImmediatePropagation();
			onMissing();
		} else if (output.includes("\n") || output.length > 1024) {
			socket.removeEventListener("message", onMessage);
		}
	};
	socket.addEventListener("message", onMessage);
}
