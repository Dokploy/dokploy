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
