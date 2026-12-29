import type { TRPCError } from "@trpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	audit: vi.fn(),
	createMailkubeNotification: vi.fn(),
	findInvitation: vi.fn(),
	findNotificationById: vi.fn(),
	findNotifications: vi.fn(),
	findOrganizationById: vi.fn(),
	getDokployUrl: vi.fn(),
	renderInvitationEmail: vi.fn(),
	updateMailkubeNotification: vi.fn(),
}));

vi.mock("@dokploy/server", async () => {
	const { sendMailkubeNotification } = await vi.importActual<
		typeof import("@dokploy/server/utils/notifications/utils")
	>("@dokploy/server/utils/notifications/utils");
	return {
		IS_CLOUD: false,
		createMailkubeNotification: mocks.createMailkubeNotification,
		findNotificationById: mocks.findNotificationById,
		findOrganizationById: mocks.findOrganizationById,
		getDokployUrl: mocks.getDokployUrl,
		hasValidLicense: vi.fn(async () => false),
		isInstanceOwner: vi.fn(async () => false),
		renderInvitationEmail: mocks.renderInvitationEmail,
		sendMailkubeNotification,
		updateMailkubeNotification: mocks.updateMailkubeNotification,
	};
});

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			invitation: { findFirst: mocks.findInvitation },
			notifications: { findMany: mocks.findNotifications },
		},
	},
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: mocks.audit,
}));

const { notificationRouter } = await import(
	"@/server/api/routers/notification"
);
const { userRouter } = await import("@/server/api/routers/user");

const ctx = {
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "owner@example.com", role: "owner" },
};
const notifications = notificationRouter.createCaller(
	ctx as Parameters<typeof notificationRouter.createCaller>[0],
);
const users = userRouter.createCaller(
	ctx as Parameters<typeof userRouter.createCaller>[0],
);

const provider = {
	apiKey: "mk_test",
	fromAddress: "dokploy@example.com",
	toAddresses: ["ops@example.com"],
};

const createInput = {
	...provider,
	name: "Team mail",
	appDeploy: true,
	appBuildError: false,
	databaseBackup: false,
	volumeBackup: false,
	dokployRestart: false,
	dokployBackup: false,
	dockerCleanup: false,
	serverThreshold: false,
};

const updateInput = {
	...createInput,
	notificationId: "notification-1",
	mailkubeId: "mk-1",
};

const fetchMock = vi.fn();

const sentBody = () =>
	JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);

beforeEach(() => {
	vi.clearAllMocks();
	fetchMock.mockReset();
	fetchMock.mockImplementation(
		async () =>
			new Response(
				JSON.stringify({ id: "em_test", message_id: "<test@msg.example.com>" }),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
	);
	vi.stubGlobal("fetch", fetchMock);
	vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("notification.createMailkube", () => {
	it("creates the notification in the active organization and audits it", async () => {
		await notifications.createMailkube(createInput);

		expect(mocks.createMailkubeNotification).toHaveBeenCalledWith(
			expect.objectContaining(createInput),
			"org-1",
		);
		expect(mocks.audit).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				action: "create",
				resourceType: "notification",
				resourceName: "Team mail",
			}),
		);
	});

	it.each([
		["apiKey", ""],
		["fromAddress", ""],
		["toAddresses", []],
	])("rejects an empty %s before creating anything", async (field, value) => {
		await expect(
			notifications.createMailkube({ ...createInput, [field]: value }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.createMailkubeNotification).not.toHaveBeenCalled();
	});

	it("answers BAD_REQUEST when the service fails", async () => {
		mocks.createMailkubeNotification.mockRejectedValue(new Error("boom"));

		await expect(
			notifications.createMailkube(createInput),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "Error creating the notification",
		});
	});
});

describe("notification.updateMailkube", () => {
	const stored = (overrides = {}) => ({
		notificationId: "notification-1",
		name: "Team mail",
		organizationId: "org-1",
		mailkubeId: "mk-1",
		...overrides,
	});

	it("updates a notification of the active organization and audits it", async () => {
		mocks.findNotificationById.mockResolvedValue(stored());
		mocks.updateMailkubeNotification.mockResolvedValue({ ok: true });

		await expect(notifications.updateMailkube(updateInput)).resolves.toEqual({
			ok: true,
		});

		expect(mocks.updateMailkubeNotification).toHaveBeenCalledWith(
			expect.objectContaining({ ...updateInput, organizationId: "org-1" }),
		);
		expect(mocks.audit).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				action: "update",
				resourceType: "notification",
				resourceId: "notification-1",
				resourceName: "Team mail",
			}),
		);
	});

	it.each([
		["another organization", { organizationId: "org-2" }],
		["a different mailkube row", { mailkubeId: "mk-other" }],
	])("refuses a notification of %s", async (_, overrides) => {
		mocks.findNotificationById.mockResolvedValue(stored(overrides));

		const error = await notifications
			.updateMailkube(updateInput)
			.catch((caught: TRPCError) => caught);

		expect(error).toMatchObject({
			code: "BAD_REQUEST",
			message: "Error updating the notification",
		});
		expect((error as TRPCError).cause).toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.updateMailkubeNotification).not.toHaveBeenCalled();
	});
});

describe("notification.testMailkubeConnection", () => {
	it("sends the test email to the given addresses", async () => {
		await expect(notifications.testMailkubeConnection(provider)).resolves.toBe(
			true,
		);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(sentBody()).toMatchObject({
			from: provider.fromAddress,
			to: provider.toAddresses,
			subject: "Test Email",
		});
	});

	it("turns a Mailkube refusal into BAD_REQUEST with its message", async () => {
		fetchMock.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						name: "invalid_api_key",
						message: "Invalid API key",
						statusCode: 403,
					}),
					{ status: 403, headers: { "content-type": "application/json" } },
				),
		);

		await expect(
			notifications.testMailkubeConnection(provider),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "Failed to send Mailkube notification Invalid API key",
		});
	});
});

describe("notification listings", () => {
	it.each([
		["all", () => notifications.all()],
		["getEmailProviders", () => notifications.getEmailProviders()],
	])("%s loads the mailkube relation", async (_, run) => {
		mocks.findNotifications.mockResolvedValue([]);

		await run();

		const [query] = mocks.findNotifications.mock.calls[0] as [
			{ with: Record<string, boolean> },
		];
		expect(query.with.mailkube).toBe(true);
	});
});

describe("user.sendInvitation", () => {
	const input = {
		invitationId: "invitation-1",
		notificationId: "notification-1",
	};

	beforeEach(() => {
		mocks.findInvitation.mockResolvedValue({ email: "new@example.com" });
		mocks.findOrganizationById.mockResolvedValue({ name: "Acme" });
		mocks.getDokployUrl.mockResolvedValue("https://dokploy.example.com");
		mocks.renderInvitationEmail.mockResolvedValue("<p>Join</p>");
	});

	it("sends the invitation through a Mailkube-only notification", async () => {
		mocks.findNotificationById.mockResolvedValue({
			email: null,
			resend: null,
			mailkube: provider,
		});

		await expect(users.sendInvitation(input)).resolves.toBe(
			"https://dokploy.example.com/invitation?token=invitation-1",
		);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(sentBody()).toEqual({
			from: provider.fromAddress,
			to: ["new@example.com"],
			subject: "You've been invited to join Acme on Dokploy",
			html: "<p>Join</p>",
		});
	});

	it("passes a Mailkube refusal on to the caller", async () => {
		mocks.findNotificationById.mockResolvedValue({ mailkube: provider });
		fetchMock.mockRejectedValue(new Error("network down"));

		await expect(users.sendInvitation(input)).rejects.toThrow(
			"Failed to send Mailkube notification network down",
		);
	});

	it("answers NOT_FOUND when no email provider is configured", async () => {
		mocks.findNotificationById.mockResolvedValue({});

		await expect(users.sendInvitation(input)).rejects.toMatchObject({
			code: "NOT_FOUND",
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
