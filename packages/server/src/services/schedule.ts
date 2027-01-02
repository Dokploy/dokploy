import path from "node:path";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { quote } from "shell-quote";
import type { z } from "zod";
import { IS_CLOUD, paths } from "../constants";
import { db } from "../db";
import type {
	createScheduleSchema,
	updateScheduleSchema,
} from "../db/schema/schedule";
import {
	databaseScheduleTypes,
	type Schedule,
	schedules,
} from "../db/schema/schedule";
import { encodeBase64 } from "../utils/docker/utils";
import { execAsync, execAsyncRemote } from "../utils/process/execAsync";
import { findMemberByUserId } from "./permission";
import { findServerById } from "./server";

export type ScheduleExtended = Awaited<ReturnType<typeof findScheduleById>>;

// Host-level schedules (server / dokploy-server) run their script as root on the
// host and must stay restricted to owners/admins, regardless of whether the
// request is also tied to a service. Attaching an accessible applicationId must
// not downgrade this to a service-access check.
export const assertHostScheduleAccess = async (
	ctx: { user: { id: string }; session: { activeOrganizationId: string } },
	scheduleType: Schedule["scheduleType"] | null | undefined,
	serverId: string | null | undefined,
) => {
	if (scheduleType !== "server" && scheduleType !== "dokploy-server") return;

	if (scheduleType === "dokploy-server" && IS_CLOUD) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Host-level schedules are not available in the cloud version.",
		});
	}

	const member = await findMemberByUserId(
		ctx.user.id,
		ctx.session.activeOrganizationId,
	);
	if (member.role !== "owner" && member.role !== "admin") {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Only owners and admins can manage server-level schedules.",
		});
	}

	if (scheduleType === "server" && serverId) {
		const targetServer = await findServerById(serverId);
		if (targetServer.organizationId !== ctx.session.activeOrganizationId) {
			throw new TRPCError({
				code: "UNAUTHORIZED",
				message: "You don't have access to this server.",
			});
		}
	}
};

export const serviceScheduleTypes = [
	"application",
	"compose",
	...databaseScheduleTypes,
] as const;

type ServiceScheduleType = (typeof serviceScheduleTypes)[number];

type ScheduleTarget = Pick<
	Partial<Schedule>,
	"scheduleType" | "serverId" | `${ServiceScheduleType}Id`
>;

export const isServiceSchedule = (
	type: Schedule["scheduleType"] | null | undefined,
): type is ServiceScheduleType =>
	serviceScheduleTypes.some((serviceType) => serviceType === type);

export const isDatabaseSchedule = (
	type: Schedule["scheduleType"] | null | undefined,
): type is (typeof databaseScheduleTypes)[number] =>
	databaseScheduleTypes.some((databaseType) => databaseType === type);

export const getScheduleServiceId = (schedule: ScheduleTarget) =>
	isServiceSchedule(schedule.scheduleType)
		? schedule[`${schedule.scheduleType}Id`]
		: null;

// runCommand picks its target from scheduleType, so any other id on the row
// would be stored unchecked.
export const assertScheduleTarget = (input: ScheduleTarget) => {
	const scheduleType = input.scheduleType ?? "application";
	const named = ([...serviceScheduleTypes, "server"] as const).filter(
		(type) => input[`${type}Id`],
	);
	const expected = scheduleType === "dokploy-server" ? [] : [scheduleType];
	if (named.join() !== expected.join()) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				scheduleType === "dokploy-server"
					? "A dokploy-server schedule cannot target a service or server"
					: `This ${scheduleType} schedule must target exactly one ${scheduleType}`,
		});
	}
};

export const createSchedule = async (
	input: z.infer<typeof createScheduleSchema>,
) => {
	const { scheduleId, ...rest } = input;
	const [newSchedule] = await db
		.insert(schedules)
		.values({
			...rest,
			shellType:
				rest.shellType ??
				(isDatabaseSchedule(rest.scheduleType) ? "sh" : "bash"),
		} as typeof schedules.$inferInsert)
		.returning();

	if (
		newSchedule &&
		(newSchedule.scheduleType === "dokploy-server" ||
			newSchedule.scheduleType === "server")
	) {
		await handleScript(newSchedule);
	}

	return newSchedule;
};

const databaseScheduleRelation = {
	columns: { name: true, appName: true, serverId: true },
	with: {
		environment: {
			columns: { environmentId: true },
			with: { project: { columns: { organizationId: true } } },
		},
	},
} as const;

export const findScheduleById = async (scheduleId: string) => {
	const schedule = await db.query.schedules.findFirst({
		where: eq(schedules.scheduleId, scheduleId),
		with: {
			application: {
				columns: { applicationId: true, appName: true, serverId: true },
				with: {
					environment: {
						columns: { environmentId: true },
						with: { project: { columns: { organizationId: true } } },
					},
				},
			},
			compose: {
				columns: {
					composeId: true,
					name: true,
					appName: true,
					composeType: true,
					serverId: true,
				},
				with: {
					environment: {
						columns: { environmentId: true },
						with: { project: { columns: { organizationId: true } } },
					},
				},
			},
			postgres: databaseScheduleRelation,
			mysql: databaseScheduleRelation,
			mariadb: databaseScheduleRelation,
			mongo: databaseScheduleRelation,
			redis: databaseScheduleRelation,
			libsql: databaseScheduleRelation,
			server: { columns: { organizationId: true } },
		},
	});

	if (!schedule) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Schedule not found",
		});
	}
	return schedule;
};

export const getScheduleDatabase = (schedule: ScheduleExtended) =>
	isDatabaseSchedule(schedule.scheduleType)
		? schedule[schedule.scheduleType]
		: null;

export const getScheduleServerId = (schedule: ScheduleExtended) =>
	schedule.serverId ||
	schedule.application?.serverId ||
	schedule.compose?.serverId ||
	getScheduleDatabase(schedule)?.serverId;

export const findScheduleOrganizationId = async (scheduleId: string) => {
	const schedule = await findScheduleById(scheduleId);

	if (schedule?.application) {
		return schedule?.application?.environment?.project?.organizationId;
	}
	if (schedule?.compose) {
		return schedule?.compose?.environment?.project?.organizationId;
	}
	const database = getScheduleDatabase(schedule);
	if (database) {
		return database.environment.project.organizationId;
	}
	if (schedule?.server) {
		return schedule.server.organizationId;
	}
	if (schedule?.organizationId) {
		return schedule.organizationId;
	}
	return null;
};

export const deleteSchedule = async (scheduleId: string) => {
	const schedule = await findScheduleById(scheduleId);
	const serverId = getScheduleServerId(schedule);
	const { SCHEDULES_PATH } = paths(!!serverId);

	const fullPath = path.join(SCHEDULES_PATH, schedule?.appName || "");
	const command = `rm -rf ${quote([fullPath])}`;
	if (serverId) {
		await execAsyncRemote(serverId, command);
	} else {
		await execAsync(command);
	}

	const scheduleResult = await db
		.delete(schedules)
		.where(eq(schedules.scheduleId, scheduleId));
	if (!scheduleResult) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Schedule not found",
		});
	}

	return true;
};

export const updateSchedule = async (
	input: z.infer<typeof updateScheduleSchema>,
) => {
	const { scheduleId, ...rest } = input;
	const [updatedSchedule] = await db
		.update(schedules)
		.set(rest as Partial<typeof schedules.$inferInsert>)
		.where(eq(schedules.scheduleId, scheduleId))
		.returning();

	if (!updatedSchedule) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Schedule not found",
		});
	}

	if (
		updatedSchedule?.scheduleType === "dokploy-server" ||
		updatedSchedule?.scheduleType === "server"
	) {
		await handleScript(updatedSchedule);
	}

	return updatedSchedule;
};

const handleScript = async (schedule: Schedule) => {
	const { SCHEDULES_PATH } = paths(!!schedule?.serverId);
	const fullPath = path.join(SCHEDULES_PATH, schedule?.appName || "");

	// Add PID and Schedule ID echo by default to all scripts
	const scriptWithPid = `echo "PID: $$ | Schedule ID: ${schedule.scheduleId}"
${schedule?.script || ""}`;

	const encodedContent = encodeBase64(scriptWithPid);
	const dir = quote([fullPath]);
	const file = quote([path.join(fullPath, "script.sh")]);
	const script = `
	 	 mkdir -p ${dir}
	 	 rm -f ${file}
		 touch ${file}
		 chmod +x ${file}
		 echo "${encodedContent}" | base64 -d > ${file}
	`;

	if (schedule?.scheduleType === "dokploy-server") {
		await execAsync(script);
	} else if (schedule?.scheduleType === "server") {
		await execAsyncRemote(schedule?.serverId || "", script);
	}
};
