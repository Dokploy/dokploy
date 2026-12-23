const element = (name, props = {}, ...children) => {
	const node = Object.assign(document.createElement(name), props);
	node.append(...children);
	return node;
};

const agreed = new WeakSet();
document.addEventListener("submit", (event) => {
	const form = event.target;
	const button = event.submitter;
	const question = form.dataset.confirm;
	if (question && !agreed.has(form)) {
		event.preventDefault();
		const cancel = element("button", {
			className: "quiet",
			value: "",
			textContent: "Cancel",
		});
		const go = element("button", {
			value: "yes",
			className: button?.classList.contains("danger") ? "danger" : "",
			textContent: button?.textContent.trim() || "Continue",
		});
		const dialog = element(
			"dialog",
			{ ariaLabel: question },
			element(
				"form",
				{ method: "dialog", className: "plain" },
				element("p", { textContent: question }),
				element("div", { className: "actions" }, cancel, go),
			),
		);
		dialog.addEventListener("close", () => {
			dialog.remove();
			if (dialog.returnValue !== "yes") return;
			agreed.add(form);
			form.requestSubmit(button);
			agreed.delete(form);
		});
		document.body.append(dialog);
		dialog.showModal();
		return;
	}
	if (event.defaultPrevented || form.method !== "post") return;
	const silent = "passkey" in form.dataset || "step" in form.dataset || form.closest("#menu");
	if (button && !silent && document.getElementById("menu")) {
		sessionStorage.setItem("sent", button.textContent.trim());
	}
	// Later, because a disabled button would not be sent with the form.
	setTimeout(() => {
		if (button && !form.dataset.passkey) button.disabled = true;
	});
});
// A page that comes back from the history would keep its buttons switched off.
addEventListener("pageshow", (event) => {
	if (!event.persisted) return;
	for (const button of document.querySelectorAll("form button:disabled")) {
		button.disabled = false;
	}
});

const sent = sessionStorage.getItem("sent");
sessionStorage.removeItem("sent");
if (
	sent &&
	document.getElementById("menu") &&
	!location.pathname.startsWith("/jobs/")
) {
	const toast = element("div", {
		className: "toast",
		role: "status",
		textContent: sent.startsWith("Save") ? "Saved" : `Done: ${sent}`,
	});
	document.body.append(toast);
	setTimeout(() => toast.remove(), 4000);
}

const back = document.querySelector("[data-back]");
if (back && history.length > 1) {
	back.hidden = false;
	back.addEventListener("click", () => history.back());
}

const themeSwitch = document.querySelector("[data-theme-switch]");
if (themeSwitch) {
	themeSwitch.hidden = false;
	themeSwitch.addEventListener("click", () => {
		const root = document.documentElement;
		const dark = root.dataset.theme
			? root.dataset.theme === "dark"
			: matchMedia("(prefers-color-scheme: dark)").matches;
		root.dataset.theme = dark ? "light" : "dark";
		localStorage.setItem("theme", root.dataset.theme);
	});
}

const create = document.querySelector(".create");
if (create && location.hash === "#new") {
	create.open = true;
	const place = new URLSearchParams(location.search).get("environment");
	const choice = create.querySelector("select[name=environment]");
	if (place && choice?.querySelector(`option[value="${CSS.escape(place)}"]`)) {
		choice.value = place;
	}
	create.querySelector("input:not([type=hidden])")?.focus();
}

const tabs = [...document.querySelectorAll("a[data-tab]")];
if (tabs.length > 0) {
	const key = `tab:${location.pathname}`;
	const open = (name) => {
		if (!tabs.some((tab) => tab.dataset.tab === name)) return;
		for (const tab of tabs) {
			const chosen = tab.dataset.tab === name;
			document
				.getElementById(`tab-${tab.dataset.tab}`)
				.classList.toggle("on", chosen);
			if (chosen) tab.setAttribute("aria-current", "page");
			else tab.removeAttribute("aria-current");
		}
		sessionStorage.setItem(key, name);
	};
	for (const tab of tabs) {
		tab.addEventListener("click", (event) => {
			if (event.ctrlKey || event.metaKey || event.shiftKey) return;
			event.preventDefault();
			history.replaceState(null, "", tab.hash);
			open(tab.dataset.tab);
		});
	}
	// Saving a form comes back without the part of the address that names the tab.
	open(location.hash.slice(1) || sessionStorage.getItem(key));
	addEventListener("hashchange", () => open(location.hash.slice(1)));
}
document.querySelector(".tabs [aria-current]")?.scrollIntoView({
	block: "nearest",
	inline: "center",
});

for (const select of document.querySelectorAll("[data-autosubmit]")) {
	select.addEventListener("change", () => select.form.requestSubmit());
}

const log = document.getElementById("job-log");
if (log && log.dataset.status === "running") {
	let next = Number(log.dataset.next);
	const poll = async () => {
		try {
			const response = await fetch(`/jobs/${log.dataset.job}/log?from=${next}`);
			if (!response.ok) throw new Error(String(response.status));
			const update = await response.json();
			const atBottom =
				log.scrollHeight - log.scrollTop - log.clientHeight < 40;
			log.append(update.text);
			next = update.next;
			if (atBottom) log.scrollTop = log.scrollHeight;
			if (update.status !== "running") {
				location.reload();
				return;
			}
		} catch {
			// The server may be restarting; keep polling.
		}
		setTimeout(poll, 1000);
	};
	poll();
}

const live = document.querySelector("#live-log[data-live]");
if (live) {
	const address = new URL(location.href);
	address.searchParams.set("raw", "text");
	live.scrollTop = live.scrollHeight;
	const update = async () => {
		try {
			const reading = String(getSelection()) !== "";
			if (!document.hidden && !reading) {
				const response = await fetch(address);
				if (!response.ok || response.redirected) return;
				const text = await response.text();
				const atBottom =
					live.scrollHeight - live.scrollTop - live.clientHeight < 40;
				if (live.textContent !== text) live.textContent = text;
				if (atBottom) live.scrollTop = live.scrollHeight;
			}
		} catch {
			// The server may be restarting; keep trying.
		}
		setTimeout(update, 3000);
	};
	setTimeout(update, 3000);
}

for (const figure of document.querySelectorAll("[data-chart]")) {
	const { times, series } = JSON.parse(figure.dataset.chart);
	const plot = figure.querySelector(".plot");
	const cursor = plot.querySelector(".cursor");
	const tip = plot.querySelector(".tip");
	const last = times.length - 1;
	let at = last;

	const hide = () => {
		cursor.hidden = true;
		tip.hidden = true;
	};
	const show = (index) => {
		at = Math.min(last, Math.max(0, index));
		const x = (at / last) * plot.clientWidth;
		const rows = [document.createElement("div")];
		rows[0].textContent = times[at];
		series.forEach((line, i) => {
			const row = document.createElement("div");
			const key = document.createElement("i");
			key.className = `key s${i + 1}`;
			const value = document.createElement("strong");
			value.textContent = line.values[at];
			row.append(key, value, ` ${line.name}`);
			rows.push(row);
		});
		tip.replaceChildren(...rows);
		cursor.hidden = false;
		tip.hidden = false;
		cursor.style.left = `${x}px`;
		const right = x + 10 + tip.offsetWidth <= plot.clientWidth;
		tip.style.left = `${right ? x + 10 : Math.max(-60, x - 10 - tip.offsetWidth)}px`;
	};
	plot.addEventListener("pointermove", (event) => {
		const box = plot.getBoundingClientRect();
		show(Math.round(((event.clientX - box.left) / box.width) * last));
	});
	plot.addEventListener("pointerleave", hide);
	plot.addEventListener("focus", () => show(at));
	plot.addEventListener("blur", hide);
	plot.addEventListener("keydown", (event) => {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
		if (!step) return;
		event.preventDefault();
		show(at + step);
	});
}

const toBytes = (text) =>
	Uint8Array.from(
		atob(text.replaceAll("-", "+").replaceAll("_", "/")),
		(c) => c.charCodeAt(0),
	);
const toText = (buffer) =>
	btoa(String.fromCharCode(...new Uint8Array(buffer)))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

const send = async (url, options) => {
	const response = await fetch(url, { method: "POST", ...options });
	const answer = await response.json();
	if (!response.ok) throw new Error(answer.error);
	return answer;
};
const sendJson = (url, body) =>
	send(url, {
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

const addPasskey = async (form) => {
	const options = await send(form.action, {
		body: new URLSearchParams(new FormData(form)),
	});
	options.challenge = toBytes(options.challenge);
	options.user.id = toBytes(options.user.id);
	for (const known of options.excludeCredentials) known.id = toBytes(known.id);
	const { response } = await navigator.credentials.create({
		publicKey: options,
	});
	return sendJson("/account/passkeys", {
		client: toText(response.clientDataJSON),
		attestation: toText(response.attestationObject),
		transports: response.getTransports?.() ?? [],
	});
};

const usePasskey = async (form) => {
	const options = await send(form.action);
	options.challenge = toBytes(options.challenge);
	const { id, response } = await navigator.credentials.get({
		publicKey: options,
	});
	return sendJson("/login/passkey", {
		id,
		client: toText(response.clientDataJSON),
		data: toText(response.authenticatorData),
		signature: toText(response.signature),
		invitation: form.dataset.invitation ?? "",
	});
};

for (const form of document.querySelectorAll("[data-passkey]")) {
	const message = form.querySelector("[role=alert]");
	const button = form.querySelector("button");
	if (!window.PublicKeyCredential) {
		if (form.dataset.passkey === "add") {
			button.disabled = true;
			message.textContent =
				"This browser offers passkeys only on pages with HTTPS.";
			message.hidden = false;
		}
		continue;
	}
	form.hidden = false;
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		message.hidden = true;
		button.disabled = true;
		try {
			const work = form.dataset.passkey === "add" ? addPasskey : usePasskey;
			location.href = (await work(form)).next;
		} catch (error) {
			message.textContent =
				error.name === "NotAllowedError"
					? "Cancelled, or no passkey was found."
					: error.name === "InvalidStateError"
						? "This device already has a passkey for your account."
						: error.message;
			message.hidden = false;
		}
		button.disabled = false;
	});
}
