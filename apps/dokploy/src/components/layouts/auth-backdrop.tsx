import { Boxes, Clock, Database, Zap } from "lucide-react";
import type { ComponentType } from "react";

const NODE_WIDTH = 188;
const NODE_HEIGHT = 58;

const NextjsIcon = ({ className }: { className?: string }) => (
	<svg viewBox="0 0 24 24" fill="currentColor" className={className}>
		<path d="M18.665 21.978C16.758 23.255 14.465 24 12 24 5.377 24 0 18.623 0 12S5.377 0 12 0s12 5.377 12 12c0 3.583-1.574 6.801-4.067 9.001L9.219 7.2H7.2v9.596h1.615V9.251l9.85 12.727Zm-3.332-8.533 1.6 2.061V7.2h-1.6v6.245Z" />
	</svg>
);

const NodejsIcon = ({ className }: { className?: string }) => (
	<svg viewBox="0 0 24 24" fill="currentColor" className={className}>
		<path d="M11.998 24c-.321 0-.641-.084-.922-.247l-2.936-1.737c-.438-.245-.224-.332-.08-.383.585-.203.703-.25 1.328-.604.065-.037.151-.023.218.017l2.256 1.339a.29.29 0 0 0 .272 0l8.795-5.076a.277.277 0 0 0 .134-.238V6.921a.283.283 0 0 0-.137-.242l-8.791-5.072a.278.278 0 0 0-.271 0L3.075 6.68a.284.284 0 0 0-.139.241v10.15a.27.27 0 0 0 .139.235l2.409 1.392c1.307.654 2.108-.116 2.108-.89V7.787c0-.142.114-.253.256-.253h1.115c.139 0 .255.112.255.253v10.021c0 1.745-.95 2.745-2.604 2.745-.508 0-.909 0-2.026-.551L2.28 18.675a1.857 1.857 0 0 1-.922-1.604V6.921c0-.659.353-1.275.922-1.603L11.075.236a1.93 1.93 0 0 1 1.848 0l8.794 5.082c.57.329.924.944.924 1.603v10.15a1.86 1.86 0 0 1-.924 1.604l-8.794 5.078c-.28.163-.599.247-.925.247zm7.101-10.007c0-1.9-1.284-2.406-3.987-2.763-2.731-.361-3.009-.548-3.009-1.187 0-.528.235-1.233 2.258-1.233 1.807 0 2.473.389 2.747 1.607a.254.254 0 0 0 .247.199h1.141a.26.26 0 0 0 .253-.277c-.177-2.098-1.571-3.076-4.388-3.076-2.508 0-4.004 1.058-4.004 2.833 0 1.925 1.488 2.457 3.895 2.695 2.88.282 3.103.703 3.103 1.269 0 .983-.789 1.402-2.642 1.402-2.327 0-2.839-.584-3.011-1.742a.255.255 0 0 0-.253-.215h-1.137a.253.253 0 0 0-.254.253c0 1.482.806 3.248 4.655 3.248 2.788.001 4.386-1.096 4.386-3.013z" />
	</svg>
);

const NODES = {
	web: {
		x: 240,
		y: 190,
		name: "web",
		kind: "Next.js",
		icon: NextjsIcon,
	},
	postgres: {
		x: 150,
		y: 450,
		name: "postgres",
		kind: "PostgreSQL 17",
		icon: Database,
	},
	worker: {
		x: 290,
		y: 660,
		name: "worker",
		kind: "Compose",
		icon: Boxes,
	},
	api: {
		x: 1020,
		y: 220,
		name: "api",
		kind: "Node.js",
		icon: NodejsIcon,
	},
	redis: {
		x: 1100,
		y: 460,
		name: "redis",
		kind: "Redis 7",
		icon: Zap,
	},
	cron: {
		x: 990,
		y: 680,
		name: "cron",
		kind: "Schedule",
		icon: Clock,
	},
} satisfies Record<
	string,
	{
		x: number;
		y: number;
		name: string;
		kind: string;
		icon: ComponentType<{ className?: string }>;
	}
>;

type NodeId = keyof typeof NODES;

const EDGES: [NodeId, NodeId][] = [
	["web", "api"],
	["web", "postgres"],
	["api", "redis"],
	["worker", "postgres"],
	["worker", "redis"],
	["cron", "redis"],
];

const edgePath = (fromId: NodeId, toId: NodeId) => {
	const a = NODES[fromId];
	const b = NODES[toId];
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	if (Math.abs(dx) > Math.abs(dy)) {
		const x1 = dx > 0 ? a.x + NODE_WIDTH : a.x;
		const x2 = dx > 0 ? b.x : b.x + NODE_WIDTH;
		const y1 = a.y + NODE_HEIGHT / 2;
		const y2 = b.y + NODE_HEIGHT / 2;
		const mid = (x1 + x2) / 2;
		return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
	}
	const x1 = a.x + NODE_WIDTH / 2;
	const x2 = b.x + NODE_WIDTH / 2;
	const y1 = dy > 0 ? a.y + NODE_HEIGHT : a.y;
	const y2 = dy > 0 ? b.y : b.y + NODE_HEIGHT;
	const mid = (y1 + y2) / 2;
	return `M${x1} ${y1} C${x1} ${mid} ${x2} ${mid} ${x2} ${y2}`;
};

export const AuthBackdrop = () => (
	<div
		aria-hidden
		className="pointer-events-none absolute inset-0 overflow-hidden"
	>
		<div className="absolute inset-x-0 top-0 hidden h-[520px] dark:block bg-[radial-gradient(ellipse_50%_60%_at_50%_0%,color-mix(in_srgb,var(--foreground)_7%,transparent),transparent)]" />
		<div className="absolute inset-0 [perspective:1400px]">
			<div className="absolute inset-[-5%_-8%_-15%] origin-[50%_60%] [transform:rotateX(40deg)] mask-[radial-gradient(ellipse_60%_60%_at_50%_50%,black_30%,transparent_85%)]">
				<div className="absolute inset-0 bg-[linear-gradient(to_right,color-mix(in_srgb,var(--foreground)_7%,transparent)_1px,transparent_1px),linear-gradient(to_bottom,color-mix(in_srgb,var(--foreground)_7%,transparent)_1px,transparent_1px)] bg-size-[56px_56px]" />
				<svg
					viewBox="0 0 1440 900"
					preserveAspectRatio="xMidYMid slice"
					className="absolute inset-0 hidden size-full md:block"
				>
					<g className="auth-graph">
						{EDGES.map(([from, to], i) => (
							<path
								key={`${from}-${to}`}
								d={edgePath(from, to)}
								pathLength={1}
								strokeDasharray="1"
								className="auth-edge"
								style={{ animationDelay: `${300 + i * 120}ms` }}
								fill="none"
								stroke="color-mix(in srgb, var(--muted-foreground) 30%, transparent)"
								strokeWidth={1.25}
							/>
						))}
						{EDGES.map(([from, to], i) => (
							<circle
								key={`packet-${from}-${to}`}
								r={2.5}
								fill="var(--foreground)"
								opacity={0}
							>
								<animateMotion
									dur={`${5 + (i % 3) * 1.5}s`}
									begin={`${2.5 + i * 1.7}s`}
									repeatCount="indefinite"
									path={edgePath(from, to)}
								/>
								<animate
									attributeName="opacity"
									values="0;0.7;0.7;0"
									keyTimes="0;0.15;0.85;1"
									dur={`${5 + (i % 3) * 1.5}s`}
									begin={`${2.5 + i * 1.7}s`}
									repeatCount="indefinite"
								/>
							</circle>
						))}
						{Object.values(NODES).map((node, i) => (
							<foreignObject
								key={node.name}
								x={node.x}
								y={node.y}
								width={NODE_WIDTH}
								height={NODE_HEIGHT}
							>
								<div
									className="auth-node flex size-full items-center gap-2.5 rounded-lg border border-border bg-background px-3"
									style={{ animationDelay: `${150 + i * 90}ms` }}
								>
									<span className="flex size-6 flex-none items-center justify-center rounded-md border border-border text-muted-foreground">
										<node.icon className="size-3.5" />
									</span>
									<span className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="truncate font-sans text-xs text-foreground">
											{node.name}
										</span>
										<span className="truncate text-[11px] text-muted-foreground/70">
											{node.kind}
										</span>
									</span>
								</div>
							</foreignObject>
						))}
					</g>
				</svg>
			</div>
		</div>
		<div className="absolute inset-x-0 bottom-0 h-1/3 bg-[linear-gradient(to_top,var(--background),transparent)]" />
	</div>
);
