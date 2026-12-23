const screen = document.getElementById("terminal");
const status = document.getElementById("terminal-status");
const reconnect = document.getElementById("reconnect");
const term = new Terminal({
	cursorBlink: true,
	fontSize: 14,
	scrollback: 5000,
	theme: { background: "#131416" },
});
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.open(screen);
fit.fit();

const encoder = new TextEncoder();
let socket;

function send(data) {
	if (socket?.readyState === WebSocket.OPEN) socket.send(encoder.encode(data));
}

function connect() {
	const url = new URL(screen.dataset.url, location.href);
	url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
	url.searchParams.set("cols", term.cols);
	url.searchParams.set("rows", term.rows);
	status.textContent = "Connecting…";
	reconnect.hidden = true;
	term.reset();
	socket = new WebSocket(url);
	socket.binaryType = "arraybuffer";
	socket.onmessage = (event) => {
		if (typeof event.data === "string") {
			status.textContent = event.data;
			if (event.data === "Connected") {
				// The window may have changed size while the connection was being made.
				resize();
				term.focus();
			}
		} else {
			term.write(new Uint8Array(event.data));
		}
	};
	socket.onclose = () => {
		if (["Connecting…", "Connected"].includes(status.textContent)) {
			status.textContent = "The connection was closed.";
		}
		reconnect.hidden = false;
	};
}

function resize() {
	if (socket?.readyState === WebSocket.OPEN) {
		socket.send(`${term.cols}x${term.rows}`);
	}
}

term.onData(send);
term.onResize(resize);
new ResizeObserver(() => fit.fit()).observe(screen);
reconnect.addEventListener("click", connect);
for (const key of document.querySelectorAll("[data-key]")) {
	key.addEventListener("click", () => {
		send(String.fromCharCode(...key.dataset.key.split(" ").map(Number)));
		term.focus();
	});
}
connect();
