import { useId } from "react";
import {
	Area,
	AreaChart,
	CartesianGrid,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { type ChartConfig, ChartContainer } from "~/components/ui/chart";
import { formatChartTick, formatTimestamp } from "~/lib/utils";

const niceCeil = (value: number) => {
	if (value <= 0) return 1;
	const magnitude = 10 ** Math.floor(Math.log10(value));
	const step = [1, 2, 2.5, 5, 10].find((n) => n * magnitude >= value) ?? 10;
	return step * magnitude;
};

export interface MetricSeries {
	key: string;
	label: string;
	color: string;
}

interface Props {
	title: string;
	value: string;
	detail?: string;
	data: Record<string, number>[];
	series: MetricSeries[];
	domain: [number, number];
	format: (value: number) => string;
	max?: number;
}

export const MetricChart = ({
	title,
	value,
	detail,
	data,
	series,
	domain,
	format,
	max,
}: Props) => {
	const id = useId().replace(/:/g, "");
	const dataMax = Math.max(
		0,
		...data.flatMap((point) => series.map((s) => point[s.key] ?? 0)),
	);
	const yTop = Math.min(
		max ?? Number.POSITIVE_INFINITY,
		niceCeil(dataMax * 1.15),
	);
	const config = Object.fromEntries(
		series.map((s) => [s.key, { label: s.label, color: s.color }]),
	) satisfies ChartConfig;

	return (
		<div className="flex flex-col gap-3 rounded-lg border border-border p-4">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<p className="text-xs text-muted-foreground">{title}</p>
					<p className="mt-0.5 truncate text-lg font-medium tabular-nums">
						{value}
						{detail && (
							<span className="ml-1.5 text-xs font-normal text-muted-foreground">
								{detail}
							</span>
						)}
					</p>
				</div>
				{series.length > 1 && (
					<div className="flex shrink-0 items-center gap-3 pt-0.5">
						{series.map((s) => (
							<span
								key={s.key}
								className="flex items-center gap-1.5 text-xs text-muted-foreground"
							>
								<span
									className="size-2 rounded-sm"
									style={{ background: s.color }}
								/>
								{s.label}
							</span>
						))}
					</div>
				)}
			</div>
			<ChartContainer config={config} className="aspect-auto h-36 w-full">
				<AreaChart
					data={data}
					margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
				>
					<defs>
						{series.map((s) => (
							<linearGradient
								key={s.key}
								id={`${id}-${s.key}`}
								x1="0"
								y1="0"
								x2="0"
								y2="1"
							>
								<stop offset="0%" stopColor={s.color} stopOpacity={0.25} />
								<stop offset="100%" stopColor={s.color} stopOpacity={0} />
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
						minTickGap={40}
						fontSize={10}
						tickFormatter={(v) => formatChartTick(v, domain)}
					/>
					<YAxis
						width={36}
						tickLine={false}
						axisLine={false}
						fontSize={10}
						domain={[0, yTop]}
						ticks={[0, yTop / 2, yTop]}
						tickFormatter={(v: number) =>
							`${Number(v.toFixed(v < 10 ? 2 : 0))}${max === 100 ? "%" : ""}`
						}
					/>
					<Tooltip
						cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
						content={({ active, payload, label }) =>
							active && payload?.length ? (
								<div className="rounded-md border border-border bg-card px-2.5 py-2 text-xs shadow-md">
									<p className="mb-1 text-muted-foreground">
										{formatTimestamp(label as number)}
									</p>
									{series.map((s) => (
										<p key={s.key} className="flex items-center gap-2">
											<span
												className="size-2 rounded-sm"
												style={{ background: s.color }}
											/>
											<span className="text-muted-foreground">{s.label}</span>
											<span className="ml-auto pl-3 font-medium tabular-nums">
												{format(Number(payload[0]?.payload?.[s.key] ?? 0))}
											</span>
										</p>
									))}
								</div>
							) : null
						}
					/>
					{series.map((s) => (
						<Area
							key={s.key}
							dataKey={s.key}
							name={s.label}
							type="monotone"
							isAnimationActive={false}
							fill={`url(#${id}-${s.key})`}
							stroke={s.color}
							strokeWidth={1.5}
							dot={false}
							activeDot={{ r: 3, strokeWidth: 2, stroke: "var(--card)" }}
						/>
					))}
				</AreaChart>
			</ChartContainer>
		</div>
	);
};
