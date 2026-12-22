document.addEventListener("submit", (event) => {
	const question = event.target.dataset.confirm;
	if (question && !window.confirm(question)) event.preventDefault();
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
