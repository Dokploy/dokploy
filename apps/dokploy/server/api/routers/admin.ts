import { deployAgent, findAgentSettings, IS_CLOUD } from "@dokploy/server";
import { TRPCError } from "@trpc/server";
import { apiUpdateWebServerMonitoring } from "@/server/db/schema";
import { adminProcedure, createTRPCRouter } from "../trpc";
import { audit } from "../utils/audit";

const assertSelfHosted = () => {
	if (IS_CLOUD) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "Feature disabled on cloud",
		});
	}
};

export const adminRouter = createTRPCRouter({
	setupMonitoring: adminProcedure
		.input(apiUpdateWebServerMonitoring)
		.mutation(async ({ input, ctx }) => {
			assertSelfHosted();
			await deployAgent(null, input?.agentConfig);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				metadata: { type: "setupMonitoring" },
			});
			return true;
		}),
	getAgentSettings: adminProcedure.query(async () => {
		assertSelfHosted();
		return findAgentSettings(null);
	}),
});
