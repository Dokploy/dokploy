import type { Tool } from "@modelcontextprotocol/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { appRouter } from "@/server/api/root";
import type { createTRPCContext } from "@/server/api/trpc";
import {
	mergeEnv,
	REDACTED,
	redactSecrets,
	redactUrlCredentials,
} from "./redact";

type Context = Awaited<ReturnType<typeof createTRPCContext>>;
type Caller = ReturnType<typeof appRouter.createCaller>;
type Args = Record<string, unknown>;
type Kind = "read" | "write" | "destructive";

type McpTool = {
	definition: Tool;
	run: (caller: Caller, args: Args) => Promise<unknown>;
};

const MAX_RESULT_LENGTH = 100_000;

const defineTool = (
	name: string,
	kind: Kind,
	description: string,
	schema: z.ZodType,
	run: McpTool["run"],
	fields?: string[],
): McpTool => {
	const {
		$schema: _,
		properties = {},
		required = [],
		...rest
	} = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" });
	const visible = (field: string) => !fields || fields.includes(field);
	return {
		definition: {
			name,
			description,
			inputSchema: {
				...rest,
				type: "object",
				properties: Object.fromEntries(
					Object.entries(properties).filter(([field]) => visible(field)),
				) as Tool["inputSchema"]["properties"],
				required: required.filter(visible),
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: kind === "read",
				destructiveHint: kind === "destructive",
			},
		},
		run,
	};
};

const callProcedure = (caller: Caller, path: string, input?: unknown) => {
	const [router = "", procedure = ""] = path.split(".");
	return (
		caller as unknown as Record<
			string,
			Record<string, (input?: unknown) => Promise<unknown>>
		>
	)[router]![procedure]!(input);
};

const procedures = appRouter._def.procedures as unknown as Record<
	string,
	{ _def: { inputs: z.ZodType[] } }
>;

/** Exposes a tRPC procedure as is. `fields` narrows what the client may send. */
const fromProcedure = (
	path: string,
	kind: Kind,
	description: string,
	fields?: string[],
) =>
	defineTool(
		path.replace(".", "-"),
		kind,
		description,
		procedures[path]?._def.inputs[0] ?? z.object({}),
		(caller, args) => callProcedure(caller, path, args),
		fields,
	);

const envChangesSchema = z.object({
	set: z
		.record(z.string().regex(/^[A-Za-z_][\w.-]*$/), z.string())
		.default({})
		.describe("Variables to add or change"),
	unset: z.array(z.string()).default([]).describe("Variable names to remove"),
});
const applicationEnvSchema = envChangesSchema.extend({
	applicationId: z.string().min(1),
});
const composeEnvSchema = envChangesSchema.extend({
	composeId: z.string().min(1),
});

const envEdits = new Map<string, Promise<unknown>>();

// Saving replaces the whole environment, so parallel edits would undo each other.
const editEnvInTurn = async <T>(serviceId: string, edit: () => Promise<T>) => {
	const previous = envEdits.get(serviceId);
	const current = previous ? previous.then(edit, edit) : edit();
	envEdits.set(serviceId, current);
	try {
		return await current;
	} finally {
		if (envEdits.get(serviceId) === current) envEdits.delete(serviceId);
	}
};

const databaseSchema = z.object({
	type: z.enum(["postgres", "mysql", "mariadb", "mongo", "redis"]),
	databaseId: z.string().min(1),
});
const databaseLogsSchema = databaseSchema.extend({
	tail: z.number().int().min(1).max(10000).default(100),
});

const databaseTool = (
	action: string,
	kind: Kind,
	description: string,
	schema: typeof databaseSchema = databaseSchema,
) =>
	defineTool(
		`database-${action}`,
		kind,
		description,
		schema,
		(caller, args) => {
			const { type, databaseId, ...rest } = schema.parse(args);
			return callProcedure(caller, `${type}.${action}`, {
				[`${type}Id`]: databaseId,
				...rest,
			});
		},
	);

const templateSearchSchema = z.object({
	query: z.string().trim().min(1).describe("Name, tag or description"),
});

const tools = [
	fromProcedure(
		"organization.active",
		"read",
		"Get the organization this connection works in",
	),
	fromProcedure(
		"project.all",
		"read",
		"List projects with their environments and services. Start here to find ids",
	),
	fromProcedure("project.one", "read", "Get a project"),
	fromProcedure(
		"project.create",
		"write",
		"Create a project. It comes with a production environment",
		["name", "description"],
	),
	fromProcedure(
		"environment.byProjectId",
		"read",
		"List a project's environments",
	),
	fromProcedure(
		"environment.create",
		"write",
		"Create an environment in a project",
	),
	fromProcedure(
		"server.all",
		"read",
		"List remote servers. Services without a serverId run on the Dokploy server",
	),

	fromProcedure(
		"application.create",
		"write",
		"Create an application. Set its source and build type before deploying it",
	),
	fromProcedure(
		"application.one",
		"read",
		"Get an application's configuration",
	),
	fromProcedure(
		"application.update",
		"write",
		"Change an application. To run a Docker image set sourceType to docker and dockerImage",
		[
			"applicationId",
			"name",
			"description",
			"sourceType",
			"dockerImage",
			"command",
			"args",
			"replicas",
			"autoDeploy",
			"memoryReservation",
			"memoryLimit",
			"cpuReservation",
			"cpuLimit",
		],
	),
	fromProcedure(
		"application.saveGithubProvider",
		"write",
		"Deploy an application from a connected GitHub repository",
	),
	fromProcedure(
		"application.saveGitProvider",
		"write",
		"Deploy an application from any Git URL",
	),
	fromProcedure(
		"application.saveBuildType",
		"write",
		"Set how an application is built",
	),
	defineTool(
		"application-setEnvironment",
		"write",
		"Add, change or remove an application's environment variables. Others are kept. Redeploy to apply",
		applicationEnvSchema,
		async (caller, args) => {
			const { applicationId, set, unset } = applicationEnvSchema.parse(args);
			return editEnvInTurn(applicationId, async () => {
				const current = await caller.application.one({ applicationId });
				return caller.application.saveEnvironment({
					applicationId,
					env: mergeEnv(current.env, set, unset),
					buildArgs: current.buildArgs,
					buildSecrets: current.buildSecrets,
					createEnvFile: current.createEnvFile,
				});
			});
		},
	),
	fromProcedure(
		"application.deploy",
		"write",
		"Deploy an application. Returns before it ends: follow it with deployment-allByType",
	),
	fromProcedure(
		"application.redeploy",
		"write",
		"Rebuild an application without fetching its source again",
	),
	fromProcedure("application.start", "write", "Start an application"),
	fromProcedure("application.stop", "destructive", "Stop an application"),
	fromProcedure(
		"application.readLogs",
		"read",
		"Read an application's runtime logs",
	),

	fromProcedure(
		"compose.create",
		"write",
		"Create a Docker Compose service. Use sourceType raw with composeFile for inline content",
	),
	fromProcedure("compose.one", "read", "Get a Compose service's configuration"),
	fromProcedure("compose.update", "write", "Change a Compose service", [
		"composeId",
		"name",
		"description",
		"sourceType",
		"composeFile",
		"composePath",
		"githubId",
		"repository",
		"owner",
		"branch",
		"customGitUrl",
		"customGitBranch",
		"autoDeploy",
	]),
	defineTool(
		"compose-setEnvironment",
		"write",
		"Add, change or remove a Compose service's environment variables. Others are kept. Redeploy to apply",
		composeEnvSchema,
		async (caller, args) => {
			const { composeId, set, unset } = composeEnvSchema.parse(args);
			return editEnvInTurn(composeId, async () => {
				const current = await caller.compose.one({ composeId });
				return caller.compose.saveEnvironment({
					composeId,
					env: mergeEnv(current.env, set, unset),
					createEnvFile: current.createEnvFile,
				});
			});
		},
	),
	fromProcedure(
		"compose.deploy",
		"write",
		"Deploy a Compose service. Returns before it ends: follow it with deployment-allByType",
		["composeId", "title", "description"],
	),
	fromProcedure(
		"compose.redeploy",
		"write",
		"Redeploy a Compose service without fetching its source again",
		["composeId", "title", "description"],
	),
	fromProcedure("compose.start", "write", "Start a Compose service"),
	fromProcedure("compose.stop", "destructive", "Stop a Compose service"),
	fromProcedure(
		"docker.getContainersByAppNameMatch",
		"read",
		"List a Compose service's containers by its appName, to get a containerId for compose-readLogs",
	),
	fromProcedure(
		"compose.readLogs",
		"read",
		"Read the runtime logs of one container of a Compose service",
	),
	defineTool(
		"template-search",
		"read",
		"Search ready-made apps to create with compose-deployTemplate",
		templateSearchSchema,
		async (caller, args) => {
			const query = templateSearchSchema.parse(args).query.toLowerCase();
			const templates = await caller.compose.templates({});
			return templates
				.filter(({ id, name, description, tags }) =>
					[id, name, description, ...(tags ?? [])].some((text) =>
						text?.toLowerCase().includes(query),
					),
				)
				.slice(0, 20)
				.map(({ id, name, description }) => ({ id, name, description }));
		},
	),
	fromProcedure(
		"compose.deployTemplate",
		"write",
		"Create a Compose service from a template. Deploy it afterwards with compose-deploy",
		["environmentId", "serverId", "id"],
	),

	fromProcedure("postgres.create", "write", "Create a PostgreSQL database"),
	fromProcedure("mysql.create", "write", "Create a MySQL database"),
	fromProcedure("mariadb.create", "write", "Create a MariaDB database"),
	fromProcedure("mongo.create", "write", "Create a MongoDB database"),
	fromProcedure("redis.create", "write", "Create a Redis database"),
	databaseTool("one", "read", "Get a database's configuration"),
	databaseTool("deploy", "write", "Deploy a database"),
	databaseTool("start", "write", "Start a database"),
	databaseTool("stop", "destructive", "Stop a database"),
	databaseTool(
		"readLogs",
		"read",
		"Read a database's logs",
		databaseLogsSchema,
	),

	fromProcedure(
		"domain.byApplicationId",
		"read",
		"List an application's domains",
	),
	fromProcedure(
		"domain.byComposeId",
		"read",
		"List a Compose service's domains",
	),
	fromProcedure(
		"domain.generateDomain",
		"write",
		"Suggest a free test domain. It is not saved: pass it to domain-create",
	),
	fromProcedure(
		"domain.create",
		"write",
		"Add a domain to an application or to a Compose service (with its serviceName)",
	),
	fromProcedure("domain.update", "write", "Change a domain"),
	fromProcedure("domain.delete", "destructive", "Delete a domain"),

	fromProcedure(
		"deployment.allByType",
		"read",
		"List the deployments of a service, newest first, with their status",
	),
	fromProcedure("deployment.readLogs", "read", "Read a deployment's build log"),

	fromProcedure(
		"github.githubProviders",
		"read",
		"List connected GitHub accounts",
	),
	fromProcedure(
		"github.getGithubRepositories",
		"read",
		"List a connected GitHub account's repositories",
	),
	fromProcedure(
		"github.getGithubBranches",
		"read",
		"List a GitHub repository's branches",
	),
];

const toolsByName = new Map(tools.map((tool) => [tool.definition.name, tool]));

export const toolDefinitions = tools.map((tool) => tool.definition);

const failure = (text: string) => ({
	isError: true,
	content: [{ type: "text" as const, text }],
});

const errorMessage = (error: unknown) => {
	const cause = error instanceof TRPCError ? error.cause : error;
	if (cause instanceof z.ZodError) return z.prettifyError(cause);
	return error instanceof Error ? error.message : "Unknown error";
};

const toText = (result: unknown) => {
	const text =
		typeof result === "string"
			? redactUrlCredentials(result)
			: (JSON.stringify(redactSecrets(result)) ?? "Done");
	return text.length > MAX_RESULT_LENGTH
		? `${text.slice(0, MAX_RESULT_LENGTH)}\n[Cut: the result was ${text.length} characters long]`
		: text;
};

export const callTool = async (ctx: Context, name: string, args: Args = {}) => {
	const tool = toolsByName.get(name);
	if (!tool) return failure(`Unknown tool: ${name}`);
	const unknownField = Object.keys(args).find(
		(field) =>
			!Object.hasOwn(tool.definition.inputSchema.properties ?? {}, field),
	);
	if (unknownField) return failure(`Unknown argument: ${unknownField}`);
	if (JSON.stringify(args).includes(REDACTED)) {
		return failure(
			`${REDACTED} stands for a hidden value and can't be saved. Leave that field out`,
		);
	}
	try {
		const result = await tool.run(appRouter.createCaller(ctx), args);
		return { content: [{ type: "text" as const, text: toText(result) }] };
	} catch (error) {
		return failure(redactUrlCredentials(errorMessage(error)));
	}
};
