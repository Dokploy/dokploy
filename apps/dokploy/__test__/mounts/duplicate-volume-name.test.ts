import { renameVolumeForDuplicate } from "@dokploy/server/services/mount";
import { describe, expect, it } from "vitest";

const mount = (
	type: "bind" | "volume" | "file",
	volumeName: string | null,
) => ({
	type,
	volumeName,
	mountPath: "/var/lib/postgresql",
});

describe("renameVolumeForDuplicate", () => {
	it("gives a duplicated database its own default data volume", () => {
		expect(
			renameVolumeForDuplicate(
				mount("volume", "myapp-db-abc123-data"),
				"myapp-db-abc123",
				"myapp-db-xyz789",
			),
		).toEqual(mount("volume", "myapp-db-xyz789-data"));
	});

	it("renames a volume named exactly after the service", () => {
		expect(
			renameVolumeForDuplicate(
				mount("volume", "myapp-db-abc123"),
				"myapp-db-abc123",
				"myapp-db-xyz789",
			).volumeName,
		).toBe("myapp-db-xyz789");
	});

	it("keeps volumes that are not named after the service", () => {
		const shared = mount("volume", "shared-uploads");
		expect(
			renameVolumeForDuplicate(shared, "myapp-db-abc123", "myapp-db-xyz789"),
		).toBe(shared);
	});

	it("does not treat a longer appName with the same prefix as the service's", () => {
		const other = mount("volume", "myapp-db-abc1234-data");
		expect(
			renameVolumeForDuplicate(other, "myapp-db-abc123", "myapp-db-xyz789"),
		).toBe(other);
	});

	it("leaves bind and file mounts alone", () => {
		const bind = mount("bind", null);
		const file = mount("file", null);
		expect(renameVolumeForDuplicate(bind, "a-1", "b-2")).toBe(bind);
		expect(renameVolumeForDuplicate(file, "a-1", "b-2")).toBe(file);
	});
});
