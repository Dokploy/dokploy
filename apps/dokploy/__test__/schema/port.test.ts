import { apiCreatePort, apiUpdatePort } from "@dokploy/server/db/schema/port";
import { describe, expect, it } from "vitest";

const validPort = {
	publishedPort: 8080,
	publishMode: "ingress",
	targetPort: 3000,
	protocol: "tcp",
};

const schemas = [
	["create", apiCreatePort, { ...validPort, applicationId: "application-id" }],
	["update", apiUpdatePort, { ...validPort, portId: "port-id" }],
] as const;

const fields = ["publishedPort", "targetPort"] as const;

describe.each(schemas)(
	"port mapping validation on %s",
	(_name, schema, input) => {
		describe.each(fields)("%s", (field) => {
			it.each([1, 8080, 65535])("accepts %s", (value) => {
				expect(schema.safeParse({ ...input, [field]: value }).success).toBe(
					true,
				);
			});

			it.each([80.5, 0, -1, 65536])("rejects %s", (value) => {
				const result = schema.safeParse({ ...input, [field]: value });

				expect(result.success).toBe(false);
				expect(result.error?.issues.map((issue) => issue.path)).toEqual([
					[field],
				]);
			});
		});
	},
);
