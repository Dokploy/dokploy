import type { Destination } from "@dokploy/server/services/destination";
import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	getWebServerSettings: vi.fn(),
	createDestination: vi.fn(),
	findDestinationById: vi.fn(),
	updateDestinationById: vi.fn(),
	findServerById: vi.fn(),
	assertServerAccess: vi.fn(),
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	findMany: vi.fn(),
}));

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: mocks.getWebServerSettings,
}));
vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));
vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@dokploy/server/db", () => ({
	db: { query: { destinations: { findMany: mocks.findMany } } },
}));
vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: mocks.findDestinationById,
	findDestinationByIdForOrganization: mocks.findDestinationById,
}));
vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<object>()),
	execAsync: mocks.execAsync,
	execAsyncRemote: mocks.execAsyncRemote,
}));
vi.mock("@/server/api/utils/audit", async (importOriginal) => ({
	...(await importOriginal<object>()),
	audit: vi.fn(async () => undefined),
	shouldAuditProcedure: vi.fn(() => false),
}));
vi.mock("@/server/api/utils/plan-limits", () => ({
	assertDatabaseBackupLimit: vi.fn(),
}));
vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
	updateJob: vi.fn(),
}));

const makeDestination = (overrides: Partial<Destination> = {}): Destination =>
	({
		destinationId: "dest-1",
		organizationId: "org-a",
		name: "aws-role-dest",
		provider: "AWS",
		accessKey: "",
		secretAccessKey: "",
		bucket: "my-backups",
		region: "us-east-1",
		endpoint: "",
		additionalFlags: [],
		encryptionEnabled: false,
		encryptionKey: null,
		createdAt: new Date(),
		...overrides,
	}) as Destination;

const loadModules = async (isCloud: boolean, role = "owner") => {
	vi.resetModules();
	vi.doMock("@dokploy/server/constants", async (importOriginal) => ({
		...(await importOriginal<object>()),
		IS_CLOUD: isCloud,
	}));
	vi.doMock("@dokploy/server", () => ({
		IS_CLOUD: isCloud,
		assertServerAccess: mocks.assertServerAccess,
		createDestination: mocks.createDestination,
		execAsync: mocks.execAsync,
		execAsyncRemote: mocks.execAsyncRemote,
		findDestinationById: mocks.findDestinationById,
		findServerById: mocks.findServerById,
		removeDestinationById: vi.fn(),
		updateDestinationById: mocks.updateDestinationById,
	}));
	const backupUtils = await import("@dokploy/server/utils/backups/utils");
	const { destinationRouter } = await import(
		"@/server/api/routers/destination"
	);
	const { backupRouter } = await import("@/server/api/routers/backup");
	const ctx = {
		session: { activeOrganizationId: "org-a" },
		user: { id: "user-1", role },
	} as never;
	return {
		...backupUtils,
		destinationCaller: destinationRouter.createCaller(ctx),
		backupCaller: backupRouter.createCaller(ctx),
	};
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getWebServerSettings.mockResolvedValue({
		s3EnvAuthOrganizationId: null,
	});
	mocks.assertServerAccess.mockResolvedValue(undefined);
	mocks.createDestination.mockResolvedValue(makeDestination());
	mocks.findDestinationById.mockResolvedValue(makeDestination());
	mocks.updateDestinationById.mockResolvedValue(makeDestination());
	mocks.findServerById.mockResolvedValue({
		serverId: "srv-1",
		organizationId: "org-a",
	});
	mocks.execAsync.mockResolvedValue({ stdout: "[]", stderr: "" });
	mocks.execAsyncRemote.mockResolvedValue({ stdout: "[]", stderr: "" });
});

describe("getS3Credentials", () => {
	it("uses --s3-env-auth=true when keys are empty and serverId is set on self-hosted", async () => {
		const { getS3Credentials } = await loadModules(false);
		const flags = getS3Credentials(makeDestination(), { serverId: "srv-1" });
		expect(flags).toEqual([
			"--s3-provider=AWS",
			"--s3-env-auth=true",
			"--s3-region=us-east-1",
			"--s3-no-check-bucket",
			"--s3-force-path-style",
		]);
		expect(flags.join(" ")).not.toContain("--s3-access-key-id");
		expect(flags.join(" ")).not.toContain("--s3-secret-access-key");
		expect(flags.join(" ")).not.toContain("--s3-endpoint");
	});

	it("uses --s3-env-auth=true when keys contain only whitespace and serverId is set", async () => {
		const { getS3Credentials } = await loadModules(false);
		const flags = getS3Credentials(
			makeDestination({ accessKey: "   ", secretAccessKey: "\t" }),
			{ serverId: "srv-1" },
		);
		expect(flags).toContain("--s3-env-auth=true");
		expect(flags.join(" ")).not.toContain("--s3-access-key-id");
		expect(flags.join(" ")).not.toContain("--s3-secret-access-key");
	});

	it.each([undefined, null, "", "   "])(
		"rejects keyless env auth when serverId is %j",
		async (serverId) => {
			const { getS3Credentials } = await loadModules(false);
			expect(() => getS3Credentials(makeDestination(), { serverId })).toThrow(
				"must be enabled by the instance owner",
			);
		},
	);

	it("rejects keyless env auth when options are omitted", async () => {
		const { getS3Credentials } = await loadModules(false);
		expect(() => getS3Credentials(makeDestination())).toThrow(
			"must be enabled by the instance owner",
		);
	});

	it("rejects keyless env auth on Cloud even when serverId is set", async () => {
		const { getS3Credentials } = await loadModules(true);
		expect(() =>
			getS3Credentials(makeDestination(), { serverId: "srv-1" }),
		).toThrow(
			"IAM role / environment authentication is not supported on Dokploy Cloud",
		);
	});

	it("uses static key flags when both accessKey and secretAccessKey are provided", async () => {
		const { getS3Credentials } = await loadModules(false);
		const flags = getS3Credentials(
			makeDestination({
				accessKey: "AKIAEXAMPLE",
				secretAccessKey: "SECRETEXAMPLE",
				endpoint: "https://s3.us-east-1.amazonaws.com",
			}),
		);
		expect(flags).toContain("--s3-access-key-id=AKIAEXAMPLE");
		expect(flags).toContain("--s3-secret-access-key=SECRETEXAMPLE");
		expect(flags.map((f) => f.replace(/\\/g, ""))).toContain(
			"--s3-endpoint=https://s3.us-east-1.amazonaws.com",
		);
		expect(flags).not.toContain("--s3-env-auth=true");
	});

	it("throws when only one of accessKey or secretAccessKey is provided", async () => {
		const { getS3Credentials } = await loadModules(false);
		expect(() =>
			getS3Credentials(
				makeDestination({ accessKey: "AKIAEXAMPLE", secretAccessKey: "" }),
				{ serverId: "srv-1" },
			),
		).toThrow(
			"Both Access Key ID and Secret Access Key must be provided together",
		);
		expect(() =>
			getS3Credentials(
				makeDestination({ accessKey: "", secretAccessKey: "SECRETEXAMPLE" }),
				{ serverId: "srv-1" },
			),
		).toThrow(
			"Both Access Key ID and Secret Access Key must be provided together",
		);
	});

	it.each([
		"--s3-env-auth",
		"--s3-env-auth=true",
		"--s3-env-auth=false",
		"--S3-ENV-AUTH=true",
	])("blocks %s in additionalFlags", async (flag) => {
		const { getS3Credentials } = await loadModules(false);
		expect(() =>
			getS3Credentials(
				makeDestination({
					accessKey: "AKIAEXAMPLE",
					secretAccessKey: "SECRETEXAMPLE",
					additionalFlags: [flag],
				}),
				{ serverId: "srv-1" },
			),
		).toThrow("The --s3-env-auth flag is not allowed in additional flags");
	});

	it("supports encrypted backups with IAM role destinations on remote servers", async () => {
		const { getRcloneFlags } = await loadModules(false);
		const encryptedDest = makeDestination({
			encryptionEnabled: true,
			encryptionKey: "0123456789abcdef-key",
		});
		const flags = getRcloneFlags(encryptedDest, ":crypt:db/backup.sql.gz", {
			serverId: "srv-1",
		});
		expect(flags).toContain("--s3-env-auth=true");
		expect(flags.some((f) => f.startsWith("--crypt-password="))).toBe(true);

		expect(() =>
			getRcloneFlags(encryptedDest, ":crypt:web-server/backup.zip"),
		).toThrow("must be enabled by the instance owner");
	});
});

describe("destination router keyless IAM role support", () => {
	const baseFields = {
		name: "EC2 IAM Role Backup",
		provider: "AWS",
		bucket: "my-backups",
		region: "us-east-1",
		endpoint: "",
		additionalFlags: [],
	};

	it("allows creating a destination without accessKey and secretAccessKey on self-hosted", async () => {
		const { destinationCaller } = await loadModules(false);
		await destinationCaller.create(baseFields);
		expect(mocks.createDestination).toHaveBeenCalledWith(
			expect.objectContaining({
				accessKey: "",
				secretAccessKey: "",
				provider: "AWS",
				bucket: "my-backups",
			}),
			"org-a",
		);
	});

	it("rejects creating a destination with only one key provided", async () => {
		const { destinationCaller } = await loadModules(false);
		await expect(
			destinationCaller.create({ ...baseFields, accessKey: "AKIAEXAMPLE" }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			destinationCaller.create({
				...baseFields,
				secretAccessKey: "SECRETEXAMPLE",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.createDestination).not.toHaveBeenCalled();
	});

	it.each(["--s3-env-auth", "--s3-env-auth=true", "--s3-env-auth=false"])(
		"rejects %s in additionalFlags on create, update, and testConnection",
		async (flag) => {
			const { destinationCaller } = await loadModules(false);
			const withKeys = {
				...baseFields,
				accessKey: "AKIAEXAMPLE",
				secretAccessKey: "SECRETEXAMPLE",
				additionalFlags: [flag],
			};

			await expect(destinationCaller.create(withKeys)).rejects.toMatchObject({
				code: "BAD_REQUEST",
			});
			await expect(
				destinationCaller.update({ ...withKeys, destinationId: "dest-1" }),
			).rejects.toMatchObject({ code: "BAD_REQUEST" });
			await expect(
				destinationCaller.testConnection({ ...withKeys, serverId: "srv-1" }),
			).rejects.toMatchObject({ code: "BAD_REQUEST" });
			expect(mocks.createDestination).not.toHaveBeenCalled();
			expect(mocks.updateDestinationById).not.toHaveBeenCalled();
			expect(mocks.execAsync).not.toHaveBeenCalled();
			expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
		},
	);

	it("keeps existing credentials on update when keys are omitted", async () => {
		const { destinationCaller } = await loadModules(false);
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({
				accessKey: "AKIAOLD",
				secretAccessKey: "SECRETOLD",
			}),
		);
		await destinationCaller.update({
			...baseFields,
			name: "Renamed Destination",
			destinationId: "dest-1",
		});
		const [, data] = mocks.updateDestinationById.mock.calls[0] ?? [];
		expect(data.name).toBe("Renamed Destination");
		expect(data.accessKey).toBeUndefined();
		expect(data.secretAccessKey).toBeUndefined();
	});

	it("rejects updating a destination with only one key sent", async () => {
		const { destinationCaller } = await loadModules(false);
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({
				accessKey: "AKIAOLD",
				secretAccessKey: "SECRETOLD",
			}),
		);
		await expect(
			destinationCaller.update({
				...baseFields,
				destinationId: "dest-1",
				accessKey: "AKIANEW",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			destinationCaller.update({
				...baseFields,
				destinationId: "dest-1",
				secretAccessKey: "SECRETNEW",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			destinationCaller.update({
				...baseFields,
				destinationId: "dest-1",
				accessKey: "",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.updateDestinationById).not.toHaveBeenCalled();
	});

	it("allows updating a destination to remove static keys and use IAM role on self-hosted", async () => {
		const { destinationCaller } = await loadModules(false);
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({
				accessKey: "AKIAOLD",
				secretAccessKey: "SECRETOLD",
			}),
		);
		await destinationCaller.update({
			...baseFields,
			destinationId: "dest-1",
			accessKey: "",
			secretAccessKey: "",
		});
		expect(mocks.updateDestinationById).toHaveBeenCalledWith(
			"dest-1",
			expect.objectContaining({
				accessKey: "",
				secretAccessKey: "",
			}),
		);
	});

	it("rejects testConnection with keyless destination when serverId is omitted", async () => {
		const { destinationCaller } = await loadModules(false);
		await expect(
			destinationCaller.testConnection(baseFields),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: expect.stringContaining("must be enabled by the instance owner"),
		});
		expect(mocks.execAsync).not.toHaveBeenCalled();
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
	});

	it("runs testConnection on the remote server with --s3-env-auth=true when serverId is set", async () => {
		const { destinationCaller } = await loadModules(false);
		await destinationCaller.testConnection({
			...baseFields,
			serverId: "srv-1",
		});
		expect(mocks.execAsync).not.toHaveBeenCalled();
		expect(mocks.execAsyncRemote).toHaveBeenCalledTimes(1);
		const [serverId, command] = mocks.execAsyncRemote.mock.calls[0] ?? [];
		expect(serverId).toBe("srv-1");
		expect(command).toContain("--s3-provider=AWS");
		expect(command).toContain("--s3-env-auth=true");
		expect(command).toContain("--s3-region=us-east-1");
		expect(command).not.toContain("--s3-access-key-id");
		expect(command).not.toContain("--s3-secret-access-key");
		expect(command).not.toContain("--s3-endpoint");
	});

	it("tests connection locally with static credentials when keys are provided without serverId", async () => {
		const { destinationCaller } = await loadModules(false);
		await destinationCaller.testConnection({
			...baseFields,
			accessKey: "AKIAEXAMPLE",
			secretAccessKey: "SECRETEXAMPLE",
			endpoint: "https://s3.us-east-1.amazonaws.com",
		});
		expect(mocks.execAsync).toHaveBeenCalledTimes(1);
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
		const [command] = mocks.execAsync.mock.calls[0] ?? [];
		expect(command).toContain("--s3-access-key-id=AKIAEXAMPLE");
		expect(command).toContain("--s3-secret-access-key=SECRETEXAMPLE");
		expect(command).not.toContain("--s3-env-auth=true");
	});

	it("rejects keyless destinations on Cloud in create, update, and testConnection", async () => {
		const { destinationCaller } = await loadModules(true);
		await expect(destinationCaller.create(baseFields)).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message:
				"Access Key ID and Secret Access Key are required on Dokploy Cloud",
		});
		await expect(
			destinationCaller.update({
				...baseFields,
				destinationId: "dest-1",
				accessKey: "",
				secretAccessKey: "",
			}),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message:
				"Access Key ID and Secret Access Key are required on Dokploy Cloud",
		});
		await expect(
			destinationCaller.testConnection({
				...baseFields,
				serverId: "srv-1",
			}),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message:
				"Access Key ID and Secret Access Key are required on Dokploy Cloud",
		});
		expect(mocks.createDestination).not.toHaveBeenCalled();
		expect(mocks.updateDestinationById).not.toHaveBeenCalled();
		expect(mocks.execAsync).not.toHaveBeenCalled();
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
	});

	it("allows omitting keys on Cloud update when destination already has stored credentials", async () => {
		const { destinationCaller } = await loadModules(true);
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({
				accessKey: "AKIAOLD",
				secretAccessKey: "SECRETOLD",
			}),
		);
		await destinationCaller.update({
			...baseFields,
			name: "Renamed Cloud Destination",
			destinationId: "dest-1",
		});
		const [, data] = mocks.updateDestinationById.mock.calls[0] ?? [];
		expect(data.name).toBe("Renamed Cloud Destination");
		expect(data.accessKey).toBeUndefined();
		expect(data.secretAccessKey).toBeUndefined();
	});

	it("allows static credentials on Cloud for create, update, and testConnection", async () => {
		const { destinationCaller } = await loadModules(true);
		const staticFields = {
			...baseFields,
			accessKey: "AKIAEXAMPLE",
			secretAccessKey: "SECRETEXAMPLE",
		};
		await destinationCaller.create(staticFields);
		await destinationCaller.update({
			...staticFields,
			destinationId: "dest-1",
		});
		await destinationCaller.testConnection({
			...staticFields,
			serverId: "srv-1",
		});
		expect(mocks.createDestination).toHaveBeenCalledTimes(1);
		expect(mocks.updateDestinationById).toHaveBeenCalledTimes(1);
		expect(mocks.execAsyncRemote).toHaveBeenCalledTimes(1);
		expect(mocks.execAsync).not.toHaveBeenCalled();
	});
});

describe("backup.listBackupFiles keyless IAM role enforcement", () => {
	it("rejects keyless destinations when serverId is not provided", async () => {
		const { backupCaller } = await loadModules(false);
		await expect(
			backupCaller.listBackupFiles({
				destinationId: "dest-1",
				search: "",
			}),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: expect.stringContaining("must be enabled by the instance owner"),
		});
		expect(mocks.execAsync).not.toHaveBeenCalled();
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
	});

	it("allows keyless destinations on self-hosted when serverId is provided", async () => {
		const { backupCaller } = await loadModules(false);
		await backupCaller.listBackupFiles({
			destinationId: "dest-1",
			search: "",
			serverId: "srv-1",
		});
		expect(mocks.execAsync).not.toHaveBeenCalled();
		expect(mocks.execAsyncRemote).toHaveBeenCalledTimes(1);
		const [serverId, command] = mocks.execAsyncRemote.mock.calls[0] ?? [];
		expect(serverId).toBe("srv-1");
		expect(command).toContain("--s3-env-auth=true");
	});

	it("rejects a serverId the member cannot access before running rclone", async () => {
		const { backupCaller } = await loadModules(false);
		mocks.assertServerAccess.mockRejectedValueOnce(
			new TRPCError({ code: "UNAUTHORIZED" }),
		);
		await expect(
			backupCaller.listBackupFiles({
				destinationId: "dest-1",
				search: "",
				serverId: "srv-other",
			}),
		).rejects.toThrow("UNAUTHORIZED");
		expect(mocks.assertServerAccess).toHaveBeenCalledWith(
			expect.objectContaining({ activeOrganizationId: "org-a" }),
			"srv-other",
		);
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
	});

	it("checks server access without a serverId so Cloud never lists from its own host", async () => {
		const { backupCaller } = await loadModules(true);
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({ accessKey: "AKIAEXAMPLE", secretAccessKey: "SECRET" }),
		);
		mocks.assertServerAccess.mockRejectedValueOnce(
			new TRPCError({ code: "UNAUTHORIZED" }),
		);
		await expect(
			backupCaller.listBackupFiles({ destinationId: "dest-1", search: "" }),
		).rejects.toThrow("UNAUTHORIZED");
		expect(mocks.assertServerAccess).toHaveBeenCalledWith(
			expect.objectContaining({ activeOrganizationId: "org-a" }),
			undefined,
		);
		expect(mocks.execAsync).not.toHaveBeenCalled();
	});

	it("rejects keyless destinations on Cloud even when serverId is provided", async () => {
		const { backupCaller } = await loadModules(true);
		await expect(
			backupCaller.listBackupFiles({
				destinationId: "dest-1",
				search: "",
				serverId: "srv-1",
			}),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message:
				"IAM role / environment authentication is not supported on Dokploy Cloud",
		});
		expect(mocks.execAsync).not.toHaveBeenCalled();
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
	});
});

const keylessInput = {
	name: "aws-role-dest",
	provider: "AWS",
	bucket: "my-backups",
	region: "us-east-1",
	endpoint: "",
	additionalFlags: [],
	accessKey: "",
	secretAccessKey: "",
};

describe("host IAM role toggle", () => {
	it("allows keyless env auth on the Dokploy server for the enabled organization", async () => {
		const { getS3Credentials } = await loadModules(false);
		const flags = getS3Credentials(makeDestination(), {
			hostEnvAuthOrganizationId: "org-a",
		});
		expect(flags).toContain("--s3-env-auth=true");
	});

	it("rejects keyless env auth on the Dokploy server for another organization", async () => {
		const { getS3Credentials } = await loadModules(false);
		expect(() =>
			getS3Credentials(makeDestination({ organizationId: "org-b" }), {
				hostEnvAuthOrganizationId: "org-a",
			}),
		).toThrow("must be enabled by the instance owner");
	});

	it("rejects keyless env auth on Cloud even if the setting is present", async () => {
		const { getS3Credentials } = await loadModules(true);
		expect(() =>
			getS3Credentials(makeDestination(), {
				hostEnvAuthOrganizationId: "org-a",
			}),
		).toThrow("not supported on Dokploy Cloud");
	});

	it("reads the setting only for the Dokploy server on self-hosted", async () => {
		mocks.getWebServerSettings.mockResolvedValue({
			s3EnvAuthOrganizationId: "org-a",
		});
		const { getS3CredentialsOptions } = await loadModules(false);
		expect(await getS3CredentialsOptions(null)).toEqual({
			serverId: null,
			hostEnvAuthOrganizationId: "org-a",
		});
		expect(await getS3CredentialsOptions("srv-1")).toEqual({
			serverId: "srv-1",
		});
		expect(mocks.getWebServerSettings).toHaveBeenCalledTimes(1);

		mocks.getWebServerSettings.mockClear();
		const cloud = await loadModules(true);
		expect(await cloud.getS3CredentialsOptions(null)).toEqual({
			serverId: null,
		});
		expect(mocks.getWebServerSettings).not.toHaveBeenCalled();
	});

	it("tests a keyless destination on the Dokploy server when enabled for the organization", async () => {
		mocks.getWebServerSettings.mockResolvedValue({
			s3EnvAuthOrganizationId: "org-a",
		});
		const { destinationCaller } = await loadModules(false);
		await destinationCaller.testConnection({
			...keylessInput,
		});
		expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
		expect(mocks.execAsync).toHaveBeenCalledWith(
			expect.stringContaining("--s3-env-auth=true"),
		);
	});

	it("lists a keyless destination on the Dokploy server when enabled for the organization", async () => {
		mocks.getWebServerSettings.mockResolvedValue({
			s3EnvAuthOrganizationId: "org-a",
		});
		const { backupCaller } = await loadModules(false);
		await backupCaller.listBackupFiles({
			destinationId: "dest-1",
			search: "",
		});
		expect(mocks.execAsync).toHaveBeenCalledWith(
			expect.stringContaining("--s3-env-auth=true"),
		);
	});
});

describe("keyless destinations are owner-only", () => {
	it.each(["admin", "member"])(
		"rejects creating a keyless destination as %s",
		async (role) => {
			const { destinationCaller } = await loadModules(false, role);
			await expect(
				destinationCaller.create({ ...keylessInput }),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
			expect(mocks.createDestination).not.toHaveBeenCalled();
		},
	);

	it.each(["admin", "member"])(
		"rejects testing a keyless destination as %s",
		async (role) => {
			const { destinationCaller } = await loadModules(false, role);
			await expect(
				destinationCaller.testConnection({
					...keylessInput,
					serverId: "srv-1",
				}),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
			expect(mocks.execAsyncRemote).not.toHaveBeenCalled();
		},
	);

	it.each(["admin", "member"])(
		"rejects editing a keyless destination as %s",
		async (role) => {
			const { destinationCaller } = await loadModules(false, role);
			await expect(
				destinationCaller.update({
					...keylessInput,
					accessKey: undefined,
					secretAccessKey: undefined,
					destinationId: "dest-1",
					name: "renamed",
				}),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
			expect(mocks.updateDestinationById).not.toHaveBeenCalled();
		},
	);

	it("rejects clearing the keys of a destination as admin", async () => {
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({ accessKey: "AKIA", secretAccessKey: "secret" }),
		);
		const { destinationCaller } = await loadModules(false, "admin");
		await expect(
			destinationCaller.update({
				...keylessInput,
				destinationId: "dest-1",
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateDestinationById).not.toHaveBeenCalled();
	});

	it("allows an admin to manage destinations with static keys", async () => {
		mocks.findDestinationById.mockResolvedValue(
			makeDestination({ accessKey: "AKIA", secretAccessKey: "secret" }),
		);
		const { destinationCaller } = await loadModules(false, "admin");
		await destinationCaller.update({
			...keylessInput,
			accessKey: undefined,
			secretAccessKey: undefined,
			destinationId: "dest-1",
			name: "renamed",
		});
		await destinationCaller.create({
			...keylessInput,
			accessKey: "AKIA",
			secretAccessKey: "secret",
		});
		expect(mocks.updateDestinationById).toHaveBeenCalled();
		expect(mocks.createDestination).toHaveBeenCalled();
	});
});
