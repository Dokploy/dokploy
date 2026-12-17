import { pgEnum } from "drizzle-orm/pg-core";
import { z } from "zod";

export const applicationStatus = pgEnum("applicationStatus", [
	"idle",
	"running",
	"done",
	"error",
]);

export const certificateType = pgEnum("certificateType", [
	"letsencrypt",
	"none",
	"custom",
]);

export const triggerType = pgEnum("triggerType", ["push", "tag"]);

export const sqldNode = pgEnum("sqldNode", ["primary", "replica"]);

export interface HealthCheckSwarm {
	Test?: string[] | undefined;
	Interval?: number | undefined;
	Timeout?: number | undefined;
	StartPeriod?: number | undefined;
	Retries?: number | undefined;
}

export interface RestartPolicySwarm {
	Condition?: string | undefined;
	Delay?: number | undefined;
	MaxAttempts?: number | undefined;
	Window?: number | undefined;
}

export interface PlacementSwarm {
	Constraints?: string[] | undefined;
	Preferences?: Array<{ Spread: { SpreadDescriptor: string } }> | undefined;
	MaxReplicas?: number | undefined;
	Platforms?:
		| Array<{
				Architecture: string;
				OS: string;
		  }>
		| undefined;
}

export interface UpdateConfigSwarm {
	Parallelism: number;
	Delay?: number | undefined;
	FailureAction?: string | undefined;
	Monitor?: number | undefined;
	MaxFailureRatio?: number | undefined;
	Order: string;
}

export interface ServiceModeSwarm {
	Replicated?: { Replicas?: number | undefined } | undefined;
	Global?: {} | undefined;
	ReplicatedJob?:
		| {
				MaxConcurrent?: number | undefined;
				TotalCompletions?: number | undefined;
		  }
		| undefined;
	GlobalJob?: {} | undefined;
}

export interface NetworkSwarm {
	Target?: string | undefined;
	Aliases?: string[] | undefined;
	DriverOpts?: { [key: string]: string } | undefined;
}

export interface LabelsSwarm {
	[name: string]: string;
}

export interface EndpointPortConfigSwarm {
	Protocol?: string | undefined;
	TargetPort?: number | undefined;
	PublishedPort?: number | undefined;
	PublishMode?: string | undefined;
}

export interface EndpointSpecSwarm {
	Mode?: string | undefined;
	Ports?: EndpointPortConfigSwarm[] | undefined;
}

export interface LogDriverSwarm {
	Name?: string | undefined;
	Options?: { [key: string]: string } | undefined;
}

export interface UlimitSwarm {
	Name: string;
	Soft: number;
	Hard: number;
}

export type UlimitsSwarm = UlimitSwarm[];

export const HealthCheckSwarmSchema = z
	.object({
		Test: z.array(z.string()).optional(),
		Interval: z.number().optional(),
		Timeout: z.number().optional(),
		StartPeriod: z.number().optional(),
		Retries: z.number().optional(),
	})
	.strict();

export const RestartPolicySwarmSchema = z
	.object({
		Condition: z.string().optional(),
		Delay: z.number().optional(),
		MaxAttempts: z.number().optional(),
		Window: z.number().optional(),
	})
	.strict();

export const PreferenceSchema = z
	.object({
		Spread: z.object({
			SpreadDescriptor: z.string(),
		}),
	})
	.strict();

export const PlatformSchema = z
	.object({
		Architecture: z.string(),
		OS: z.string(),
	})
	.strict();

export const PlacementSwarmSchema = z
	.object({
		Constraints: z.array(z.string()).optional(),
		Preferences: z.array(PreferenceSchema).optional(),
		MaxReplicas: z.number().optional(),
		Platforms: z.array(PlatformSchema).optional(),
	})
	.strict();

export const UpdateConfigSwarmSchema = z
	.object({
		Parallelism: z.number(),
		Delay: z.number().optional(),
		FailureAction: z.string().optional(),
		Monitor: z.number().optional(),
		MaxFailureRatio: z.number().optional(),
		Order: z.string(),
	})
	.strict();

export const ReplicatedSchema = z
	.object({
		Replicas: z.number().optional(),
	})
	.strict();

export const ReplicatedJobSchema = z
	.object({
		MaxConcurrent: z.number().optional(),
		TotalCompletions: z.number().optional(),
	})
	.strict();

export const ServiceModeSwarmSchema = z
	.object({
		Replicated: ReplicatedSchema.optional(),
		Global: z.object({}).optional(),
		ReplicatedJob: ReplicatedJobSchema.optional(),
		GlobalJob: z.object({}).optional(),
	})
	.strict();

export const NetworkSwarmSchema = z.array(
	z
		.object({
			Target: z.string().optional(),
			Aliases: z.array(z.string()).optional(),
			DriverOpts: z.record(z.string(), z.string()).optional(),
		})
		.strict(),
);

export const LabelsSwarmSchema = z.record(z.string(), z.string());

export const EndpointPortConfigSwarmSchema = z
	.object({
		Protocol: z.string().optional(),
		TargetPort: z.number().optional(),
		PublishedPort: z.number().optional(),
		PublishMode: z.string().optional(),
	})
	.strict();

export const EndpointSpecSwarmSchema = z
	.object({
		Mode: z.string().optional(),
		Ports: z.array(EndpointPortConfigSwarmSchema).optional(),
	})
	.strict();

export const LogDriverSwarmSchema = z
	.object({
		Name: z.string().optional(),
		Options: z.record(z.string(), z.string()).optional(),
	})
	.strict();

export const UlimitSwarmSchema = z
	.object({
		Name: z.string().min(1),
		Soft: z.number().int().min(-1),
		Hard: z.number().int().min(-1),
	})
	.strict();

export const UlimitsSwarmSchema = z.array(UlimitSwarmSchema);

export const agentConfigSchema = z.object({
	url: z.string().url(),
	token: z.string().min(1),
	interval: z.number().int().min(10),
	headers: z.string(),
	retentionDays: z.number().int().min(1),
	thresholds: z.object({
		cpu: z.number().min(0).max(100),
		memory: z.number().min(0).max(100),
	}),
});

export type AgentConfig = z.infer<typeof agentConfigSchema>;

export const defaultAgentConfig: AgentConfig = {
	url: "",
	token: "",
	interval: 60,
	headers: "",
	retentionDays: 30,
	thresholds: { cpu: 0, memory: 0 },
};

export const dockerCleanupScopes = [
	"containers",
	"images",
	"buildCache",
	"networks",
	"volumes",
] as const;

export type DockerCleanupScope = (typeof dockerCleanupScopes)[number];

const cronMonthNames = [
	"jan",
	"feb",
	"mar",
	"apr",
	"may",
	"jun",
	"jul",
	"aug",
	"sep",
	"oct",
	"nov",
	"dec",
];
const cronDayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// [min, max, names] for each field of a 5-field cron expression.
const cronFieldRanges: [number, number, string[]][] = [
	[0, 59, []], // minute
	[0, 23, []], // hour
	[1, 31, []], // day of month
	[1, 12, cronMonthNames], // month
	[0, 7, cronDayNames], // day of week
];

const isCronValueInRange = (
	value: string,
	[min, max, names]: [number, number, string[]],
) => {
	const nameIndex = names.indexOf(value.toLowerCase());
	if (nameIndex >= 0) return true;
	if (!/^\d+$/.test(value)) return false;
	const number = Number(value);
	return number >= min && number <= max;
};

const isCronFieldValid = (field: string, range: [number, number, string[]]) =>
	field.split(",").every((part) => {
		const [base = "", step, ...rest] = part.split("/");
		if (rest.length > 0) return false;
		if (step !== undefined && !/^[1-9]\d*$/.test(step)) return false;
		if (base === "*" || base === "?") return true;
		// Special day forms (L, W, #) are left to the scheduler, but their numbers must be in range.
		if (/[LW#]/.test(base)) {
			return (
				/^[\dLW#]+$/.test(base) &&
				(base.match(/\d+/g) ?? []).every((n) => isCronValueInRange(n, range))
			);
		}
		const bounds = base.split("-");
		if (bounds.length > 2) return false;
		return bounds.every((bound) => isCronValueInRange(bound, range));
	});

// Accepts standard 5-field cron syntax (plus an optional seconds field) without pulling in a parser.
// Each value must be in range for its field, so the scheduler can always register the job.
const cronExpressionSchema = z
	.string()
	.trim()
	.refine(
		(value) => {
			const fields = value.split(/\s+/);
			if (fields.length !== 5 && fields.length !== 6) return false;
			const ranges: [number, number, string[]][] =
				fields.length === 6
					? [[0, 59, []], ...cronFieldRanges]
					: cronFieldRanges;
			return fields.every(
				(field, index) =>
					/^[\d*,/\-A-Za-z?LW#]+$/.test(field) &&
					isCronFieldValid(field, ranges[index] as [number, number, string[]]),
			);
		},
		{ message: "Invalid cron expression" },
	);

export const dockerCleanupConfigSchema = z.object({
	cron: cronExpressionSchema,
	scope: z
		.array(z.enum(dockerCleanupScopes))
		.min(1, "Select at least one resource to clean up"),
	diskThreshold: z.number().int().min(1).max(99).nullable(),
});

export type DockerCleanupConfig = z.infer<typeof dockerCleanupConfigSchema>;

// Matches the behaviour of the former fixed daily cleanup, so existing installs keep it.
export const defaultDockerCleanupConfig: DockerCleanupConfig = {
	cron: "50 23 * * *",
	scope: ["containers", "images", "buildCache", "networks"],
	diskThreshold: null,
};
