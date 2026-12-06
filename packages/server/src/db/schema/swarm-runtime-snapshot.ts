import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { ApplicationRuntimeStatus } from "../../services/application-runtime";
import { server } from "./server";

export const swarmRuntimeSnapshots = pgTable("swarm_runtime_snapshot", {
	key: text("key").primaryKey(),
	serverId: text("serverId")
		.unique()
		.references(() => server.serverId, { onDelete: "cascade" }),
	statuses: jsonb("statuses").$type<Record<string, ApplicationRuntimeStatus>>(),
	checkedAt: timestamp("checkedAt", { withTimezone: true }).notNull(),
	lastSuccessfulAt: timestamp("lastSuccessfulAt", { withTimezone: true }),
});
