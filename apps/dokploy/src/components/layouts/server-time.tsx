import { useEffect, useState } from "react";
import { api } from "~/utils/api";

export const ServerTime = () => {
	const { data, dataUpdatedAt } = api.server.getServerTime.useQuery();
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);

	if (!data) return null;

	const time = new Date(
		new Date(data.time).getTime() + Math.max(0, now - dataUpdatedAt),
	);
	const offset = new Intl.DateTimeFormat("en-US", {
		timeZone: data.timezone,
		timeZoneName: "longOffset",
	})
		.formatToParts(time)
		.find((part) => part.type === "timeZoneName")
		?.value.replace("GMT", "UTC");

	return (
		<div
			title="Server time"
			className="flex flex-none items-center gap-1 rounded-full border border-border p-1 text-xs whitespace-nowrap"
		>
			<span className="px-1">
				<span className="text-muted-foreground max-lg:hidden">
					Server Time:{" "}
				</span>
				<span className="font-medium tabular-nums">
					{time.toLocaleTimeString("en-US", {
						timeZone: data.timezone,
						hourCycle: "h23",
					})}
				</span>
			</span>
			<span className="rounded-full border border-border bg-foreground/5 px-1.5 py-0.5 text-muted-foreground max-lg:hidden">
				{data.timezone} | {offset}
			</span>
		</div>
	);
};
