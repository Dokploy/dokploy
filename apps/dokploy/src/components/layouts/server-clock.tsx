import { Clock } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "~/utils/api";

const formatTime = (date: Date, options: Intl.DateTimeFormatOptions) =>
	new Intl.DateTimeFormat("en-GB", options).format(date);

export const ServerClock = () => {
	const { data, dataUpdatedAt } = api.server.getServerTime.useQuery(undefined, {
		staleTime: 10 * 60 * 1000,
	});
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);

	if (!data) return null;

	// The browser clock can be wrong, so only use it to count from the time the server sent.
	const elapsed = Math.max(0, now - dataUpdatedAt);
	const serverNow = new Date(new Date(data.time).getTime() + elapsed);
	const timeZone = data.timezone;
	const offset = new Intl.DateTimeFormat("en-GB", {
		timeZone,
		timeZoneName: "longOffset",
	})
		.formatToParts(serverNow)
		.find((part) => part.type === "timeZoneName")?.value;

	return (
		<div
			title={`Server time: ${formatTime(serverNow, { timeZone, dateStyle: "full" })} (${offset})`}
			className="hidden h-8 flex-none items-center gap-1.5 rounded-lg border border-input pr-1.5 pl-2.5 text-[11px] leading-none text-muted-foreground xl:flex"
		>
			<Clock className="size-3 flex-none" aria-hidden />
			<span className="sr-only">Server time</span>
			<span className="font-medium tabular-nums text-foreground">
				{formatTime(serverNow, { timeZone, timeStyle: "medium" })}
			</span>
			<span className="flex h-5 items-center rounded-full bg-sidebar-accent px-2">
				{timeZone}
			</span>
		</div>
	);
};
