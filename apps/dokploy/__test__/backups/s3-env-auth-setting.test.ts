import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	updateWebServerSettings: vi.fn(),
	isCloud: { value: false },
}));

vi.mock("@dokploy/server", () => ({
	get IS_CLOUD() {
		return mocks.isCloud.value;
	},
	hasValidLicense: vi.fn(async () => false),
	isInstanceOwner: mocks.isInstanceOwner,
	updateWebServerSettings: mocks.updateWebServerSettings,
}));
vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<object>()),
	get IS_CLOUD() {
		return mocks.isCloud.value;
	},
}));
vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
	shouldAuditProcedure: vi.fn(() => false),
}));
vi.mock("@/server/queues/queueSetup", () => ({
	cleanAllDeploymentQueue: vi.fn(),
}));
vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
}));

const { settingsRouter } = await import("@/server/api/routers/settings");

const callerFor = (role: string) =>
	settingsRouter.createCaller({
		session: { activeOrganizationId: "org-a" },
		user: { id: "user-1", email: "user@example.com", role },
	} as Parameters<typeof settingsRouter.createCaller>[0]);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isCloud.value = false;
	mocks.isInstanceOwner.mockResolvedValue(false);
	mocks.updateWebServerSettings.mockResolvedValue({});
});

describe("settings.updateS3EnvAuth", () => {
	it.each(["owner", "admin", "member"])(
		"rejects a %s who is not the instance owner",
		async (role) => {
			await expect(
				callerFor(role).updateS3EnvAuth({ enabled: true }),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
			expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
		},
	);

	it("enables it for the instance owner's active organization", async () => {
		mocks.isInstanceOwner.mockResolvedValue(true);
		await callerFor("owner").updateS3EnvAuth({ enabled: true });
		expect(mocks.updateWebServerSettings).toHaveBeenCalledWith({
			s3EnvAuthOrganizationId: "org-a",
		});
	});

	it("rejects enabling it for an organization the instance owner does not own", async () => {
		mocks.isInstanceOwner.mockResolvedValue(true);
		await expect(
			callerFor("admin").updateS3EnvAuth({ enabled: true }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
	});

	it("disables it", async () => {
		mocks.isInstanceOwner.mockResolvedValue(true);
		await callerFor("owner").updateS3EnvAuth({ enabled: false });
		expect(mocks.updateWebServerSettings).toHaveBeenCalledWith({
			s3EnvAuthOrganizationId: null,
		});
	});

	it("is not available on Cloud", async () => {
		mocks.isCloud.value = true;
		mocks.isInstanceOwner.mockResolvedValue(true);
		await expect(
			callerFor("owner").updateS3EnvAuth({ enabled: true }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
	});
});
