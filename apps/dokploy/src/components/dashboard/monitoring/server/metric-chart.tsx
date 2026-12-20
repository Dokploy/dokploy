import type { ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip } from "~/components/ui/chart";
import { cn, formatChartTick, formatTimestamp } from "~/lib/utils";

export type MetricSeries = {
	key: string;
	label: string;
	color: string;
};

interface Props {
	title: string;
	data: Record<string, number>[];
	domain: [number, number];
	series: MetricSeries[];
	format: (value: number) => string;
	stacked?: boolean;
	lines?: boolean;
	yDomain?: [number, number | "auto"];
	action?: ReactNode;
	className?: string;
}

const PALETTE = [1, 2, 3, 4, 5].map((i) => `var(--chart-${i})`);

export const seriesColor = (index: number) =>
	PALETTE[index] ?? `hsl(${(index * 137.5) % 360} 65% 55%)`;

export const formatBytes = (bytes: number) => {
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
};

export const formatRate = (bytesPerSecond: number) =>
	`${formatBytes(bytesPerSecond)}/s`;

export const formatPercent = (value: number) =>
	`${value < 10 ? value.toFixed(2) : value.toFixed(1)}%`;

export function MetricChart({
	title,
	data,
	domain,
	series,
	format,
	stacked,
	lines,
	yDomain = [0, "auto"],
	action,
	className,
}: Props) {
	const config = Object.fromEntries(
		series.map((s) => [s.key, { label: s.label, color: s.color }]),
	);
	const gradientId = `fill-${title.replace(/\W/g, "")}`;

	return (
		<div
			className={cn(
				"flex flex-col gap-3 rounded-lg border border-border p-4",
				className,
			)}
		>
			<div className="flex h-8 items-center justify-between gap-4">
				<p className="text-sm font-medium">{title}</p>
				{action}
			</div>
			<ChartContainer config={config} className="aspect-auto h-40 w-full">
				<AreaChart data={data} margin={{ left: 0, right: 4, top: 4 }}>
					<defs>
						{series.map((s, i) => (
							<linearGradient
								key={s.key}
								id={`${gradientId}-${i}`}
								x1="0"
								y1="0"
								x2="0"
								y2="1"
							>
								<stop
									offset="0%"
									stopColor={s.color}
									stopOpacity={stacked ? 0.55 : 0.25}
								/>
								<stop
									offset="100%"
									stopColor={s.color}
									stopOpacity={stacked ? 0.35 : 0}
								/>
							</linearGradient>
						))}
					</defs>
					<CartesianGrid
						vertical={false}
						strokeDasharray="3 3"
						stroke="var(--border)"
					/>
					<XAxis
						dataKey="timestamp"
						type="number"
						scale="time"
						domain={domain}
						tickLine={false}
						axisLine={false}
						tickMargin={6}
						minTickGap={48}
						fontSize={10}
						tickFormatter={(value) => formatChartTick(value, domain)}
					/>
					<YAxis
						width={68}
						tickLine={false}
						axisLine={false}
						fontSize={10}
						tickCount={3}
						domain={yDomain}
						tickFormatter={(value) => format(value).replace(/ /g, "\u00a0")}
					/>
					<ChartTooltip
						cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
						content={({ active, payload, label }) => {
							if (!active || !payload?.length) return null;
							const items = [...payload]
								.filter((item) => Number(item.value) > 0 || !stacked)
								.sort((a, b) => Number(b.value) - Number(a.value));
							return (
								<div className="min-w-[180px] rounded-md border border-border bg-card px-2.5 py-2 text-xs shadow-md">
									<p className="mb-1 text-muted-foreground">
										{formatTimestamp(label as number)}
									</p>
									{items.map((item) => (
										<div
											key={String(item.dataKey)}
											className="flex items-center justify-between gap-4"
										>
											<span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
												<span
													className="size-2 shrink-0 rounded-sm"
													style={{ backgroundColor: item.color }}
												/>
												<span className="max-w-[200px] truncate">
													{config[String(item.dataKey)]?.label}
												</span>
											</span>
											<span className="font-medium tabular-nums">
												{format(Number(item.value))}
											</span>
										</div>
									))}
								</div>
							);
						}}
					/>
					{series.map((s, i) => (
						<Area
							key={s.key}
							dataKey={s.key}
							type="monotone"
							stackId={stacked ? "stack" : undefined}
							isAnimationActive={false}
							fill={lines ? "none" : `url(#${gradientId}-${i})`}
							stroke={s.color}
							strokeWidth={stacked ? 1 : 1.5}
							dot={false}
						/>
					))}
				</AreaChart>
			</ChartContainer>
			{series.length > 1 && (
				<div className="flex flex-wrap gap-x-4 gap-y-1">
					{series.map((s) => (
						<span
							key={s.key}
							className="flex max-w-52 items-center gap-1.5 text-xs text-muted-foreground"
						>
							<span
								className="size-2 shrink-0 rounded-sm"
								style={{ background: s.color }}
							/>
							<span className="truncate">{s.label}</span>
						</span>
					))}
				</div>
			)}
		</div>
	);
}
