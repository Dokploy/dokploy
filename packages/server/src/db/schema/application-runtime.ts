import {
	boolean,
	integer,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import type { ApplicationRuntimeState } from "../../services/application-runtime-state";
import { applications } from "./application";

export const applicationRuntime = pgTable("application_runtime", {
	applicationId: text("applicationId")
		.primaryKey()
		.references(() => applications.applicationId, { onDelete: "cascade" }),
	state: text("state").$type<ApplicationRuntimeState>().notNull(),
	runningReplicas: integer("runningReplicas"),
	desiredReplicas: integer("desiredReplicas"),
	error: text("error"),
	observedAt: timestamp("observedAt", { withTimezone: true }),
	checkedAt: timestamp("checkedAt", { withTimezone: true }).notNull(),
	downSince: timestamp("downSince", { withTimezone: true }),
	downNotified: boolean("downNotified").default(false).notNull(),
});
