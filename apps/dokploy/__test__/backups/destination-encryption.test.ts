import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createDestination: vi.fn(),
	findDestinationById: vi.fn(),
	updateDestinationById: vi.fn(),
	findMany: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));
vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	resolvePermissions: vi.fn(async () => ({
		destination: { read: true },
	})),
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@dokploy/server/db", () => ({
	db: { query: { destinations: { findMany: mocks.findMany } } },
}));
vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	assertServerAccess: vi.fn(),
	createDestination: mocks.createDestination,
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	findDestinationById: mocks.findDestinationById,
	removeDestinationById: vi.fn(),
	updateDestinationById: mocks.updateDestinationById,
}));
vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { destinationRouter } = await import("@/server/api/routers/destination");

const caller = destinationRouter.createCaller({
	session: { activeOrganizationId: "org-a" },
	user: { id: "user-1", role: "owner" },
} as never);

const KEY = "0123456789abcdef-key";

const fields = {
	name: "dest",
	provider: "Minio",
	accessKey: "ak",
	secretAccessKey: "sk",
	bucket: "bucket",
	region: "us-east-1",
	endpoint: "http://s3.local",
	additionalFlags: [],
};

const stored = (overrides: Record<string, unknown> = {}) => ({
	...fields,
	destinationId: "dest-1",
	organizationId: "org-a",
	encryptionEnabled: false,
	encryptionKey: null,
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.createDestination.mockResolvedValue(stored());
	mocks.updateDestinationById.mockResolvedValue(stored());
});

describe("destination.create", () => {
	it("rejects encryption without a key with a readable message", async () => {
		await expect(
			caller.create({ ...fields, encryptionEnabled: true }),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "An encryption key is required to encrypt backups",
		});
		expect(mocks.createDestination).not.toHaveBeenCalled();
	});

	it("rejects keys shorter than 16 characters", async () => {
		await expect(
			caller.create({
				...fields,
				encryptionEnabled: true,
				encryptionKey: "short",
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.createDestination).not.toHaveBeenCalled();
	});

	it("rejects keys with the encrypted-value prefix", async () => {
		await expect(
			caller.create({
				...fields,
				encryptionEnabled: true,
				encryptionKey: `enc:v1:${KEY}`,
			}),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.createDestination).not.toHaveBeenCalled();
	});

	it("creates an encrypted destination", async () => {
		await caller.create({
			...fields,
			encryptionEnabled: true,
			encryptionKey: KEY,
		});
		expect(mocks.createDestination).toHaveBeenCalledWith(
			expect.objectContaining({ encryptionEnabled: true, encryptionKey: KEY }),
			"org-a",
		);
	});
});

describe("destination.update", () => {
	const update = (overrides: Record<string, unknown> = {}) =>
		caller.update({ ...fields, destinationId: "dest-1", ...overrides });

	it("leaves encryption untouched when the fields are not sent", async () => {
		mocks.findDestinationById.mockResolvedValue(
			stored({ encryptionEnabled: true, encryptionKey: KEY }),
		);
		await update();
		const [, data] = mocks.updateDestinationById.mock.calls[0] ?? [];
		expect(data.encryptionEnabled).toBeUndefined();
		expect(data.encryptionKey).toBeUndefined();
	});

	it("refuses to change a stored key", async () => {
		mocks.findDestinationById.mockResolvedValue(
			stored({ encryptionEnabled: true, encryptionKey: KEY }),
		);
		await expect(
			update({ encryptionKey: "another-key-of-16-chars" }),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "The encryption key cannot be changed",
		});
		expect(mocks.updateDestinationById).not.toHaveBeenCalled();
	});

	it("accepts the same stored key", async () => {
		mocks.findDestinationById.mockResolvedValue(
			stored({ encryptionEnabled: true, encryptionKey: KEY }),
		);
		await update({ encryptionEnabled: true, encryptionKey: KEY });
		expect(mocks.updateDestinationById).toHaveBeenCalled();
	});

	it("keeps the key when encryption is turned off", async () => {
		mocks.findDestinationById.mockResolvedValue(
			stored({ encryptionEnabled: true, encryptionKey: KEY }),
		);
		await update({ encryptionEnabled: false });
		const [, data] = mocks.updateDestinationById.mock.calls[0] ?? [];
		expect(data.encryptionEnabled).toBe(false);
		expect(data.encryptionKey).toBeUndefined();
	});

	it("re-enables with the stored key", async () => {
		mocks.findDestinationById.mockResolvedValue(stored({ encryptionKey: KEY }));
		await update({ encryptionEnabled: true });
		const [, data] = mocks.updateDestinationById.mock.calls[0] ?? [];
		expect(data.encryptionEnabled).toBe(true);
	});

	it("rejects enabling without any key", async () => {
		mocks.findDestinationById.mockResolvedValue(stored());
		await expect(update({ encryptionEnabled: true })).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "An encryption key is required to encrypt backups",
		});
	});

	it("sets the first key", async () => {
		mocks.findDestinationById.mockResolvedValue(stored());
		await update({ encryptionEnabled: true, encryptionKey: KEY });
		const [, data] = mocks.updateDestinationById.mock.calls[0] ?? [];
		expect(data.encryptionKey).toBe(KEY);
	});
});

describe("destination.one / all", () => {
	it("returns the decrypted key", async () => {
		mocks.findDestinationById.mockResolvedValue(stored({ encryptionKey: KEY }));
		const result = await caller.one({ destinationId: "dest-1" });
		expect(result.encryptionKey).toBe(KEY);
	});

	it("never hands out ciphertext as the key", async () => {
		mocks.findDestinationById.mockResolvedValue(
			stored({ encryptionKey: "enc:v1:AAAA" }),
		);
		const result = await caller.one({ destinationId: "dest-1" });
		expect(result.encryptionKey).toBe("");
		mocks.findMany.mockResolvedValue([
			stored({ encryptionKey: "enc:v1:AAAA" }),
			stored({ destinationId: "dest-2" }),
		]);
		const all = await caller.all();
		expect(all.map((d) => d.encryptionKey)).toEqual(["", null]);
	});
});
