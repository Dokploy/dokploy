import { findOwner } from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { user } from "@dokploy/server/db/schema";
import { auditAccountEvent } from "@dokploy/server/services/proprietary/audit-log";
import { eq } from "drizzle-orm";

(async () => {
	try {
		const result = await findOwner();

		const update = await db
			.update(user)
			.set({
				twoFactorEnabled: false,
			})
			.where(eq(user.id, result.userId));

		if (update) {
			await auditAccountEvent(
				{ userId: result.userId },
				{
					action: "disable",
					resourceType: "twoFactor",
					resourceId: result.userId,
					metadata: { method: "Server command line" },
				},
			);
			console.log("2FA reset successful");
		} else {
			console.log("Password reset failed");
		}

		process.exit(0);
	} catch (error) {
		console.log("Error resetting 2FA", error);
	}
})();
