import {
	index,
	jsonb,
	pgEnum,
	pgTable,
	serial,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import { server } from "./server";

export type AgentHostMetrics = {
	cpu: number;
	load: [number, number, number];
	memUsed: number;
	memTotal: number;
	swapUsed: number;
	swapTotal: number;
	diskUsed: number;
	diskTotal: number;
	diskRead: number;
	diskWrite: number;
	netRx: number;
	netTx: number;
	uptime: number;
};

export type AgentHostInfo = {
	hostname: string;
	os: string;
	kernel: string;
	arch: string;
	cpuModel: string;
	cpuCores: number;
};

export type AgentContainerMetrics = {
	id: string;
	name: string;
	image: string;
	service?: string;
	project?: string;
	state: string;
	health?: string;
	cpu: number;
	memUsed: number;
	memLimit: number;
	netRx: number;
	netTx: number;
	diskRead: number;
	diskWrite: number;
};

export const agentMetricType = pgEnum("agentMetricType", [
	"1m",
	"10m",
	"20m",
	"120m",
	"480m",
]);

export type AgentMetricType = (typeof agentMetricType.enumValues)[number];

export const agentMetrics = pgTable(
	"agent_metric",
	{
		id: serial("id").primaryKey(),
		serverId: text("serverId").references(() => server.serverId, {
			onDelete: "cascade",
		}),
		type: agentMetricType("type").notNull(),
		info: jsonb("info").$type<AgentHostInfo>().notNull(),
		host: jsonb("host").$type<AgentHostMetrics>().notNull(),
		containers: jsonb("containers").$type<AgentContainerMetrics[]>().notNull(),
		createdAt: timestamp("createdAt").notNull().defaultNow(),
	},
	(t) => [
		index("agentMetric_serverId_type_createdAt_idx").on(
			t.serverId,
			t.type,
			t.createdAt,
		),
	],
);
