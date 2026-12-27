import type { ServiceType } from "@dokploy/server/db/schema";
import { toast } from "sonner";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";

/** Saving only stores the variables; the running container gets them on the next deploy. */
export const useVariablesSavedToast = (service: {
	id: string;
	type: ServiceType;
}) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();

	const deploy = async () => {
		try {
			await runServiceAction("deploy", service);
			toast.success("Deploy requested");
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Error deploying");
		}
		await Promise.all([
			utils.environment.one.invalidate(),
			utils[service.type].one.invalidate(),
		]);
	};

	return () =>
		toast.success("Variables saved", {
			description: "The service uses them after the next deploy.",
			duration: 10_000,
			action: permissions?.deployment.create
				? { label: "Deploy", onClick: deploy }
				: undefined,
		});
};
