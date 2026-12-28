import { expect, it, vi } from "vitest";
import { watchBashStartup } from "../../src/lib/container-shell";

const missing = 'exec: "bash": executable file not found in $PATH';

function setup() {
	const socket = new EventTarget() as WebSocket;
	const fallback = vi.fn();
	const display = vi.fn();
	watchBashStartup(socket, fallback);
	socket.addEventListener("message", display);
	const send = (data: string) =>
		socket.dispatchEvent(new MessageEvent("message", { data }));
	return { send, fallback, display };
}

it.each([
	"",
	"OCI runtime exec failed: exec failed: unable to start container process: ",
])("retries missing bash once with prefix %s", (prefix) => {
	const { send, fallback, display } = setup();
	send(`${prefix}${missing}\r\n`);
	expect(display).not.toHaveBeenCalled();
	send(missing);
	expect(fallback).toHaveBeenCalledTimes(1);
});

it("recognizes fragmented startup errors", () => {
	const { send, fallback } = setup();
	send(missing.slice(0, 10));
	send(missing.slice(10));
	expect(fallback).toHaveBeenCalledOnce();
});

it.each([
	"/ $ ",
	"permission denied\n",
	"Container closed with code: 127\n",
	'exec: "sh": executable file not found in $PATH\n',
])("preserves other terminal output: %s", (output) => {
	const { send, fallback, display } = setup();
	send(output);
	send(missing);
	expect(fallback).not.toHaveBeenCalled();
	expect(display).toHaveBeenCalledTimes(2);
});
