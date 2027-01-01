import { withPreviewDeploymentLock } from "../../services/preview-deployment";
import { type ApplicationNested, mechanizeDockerContainer } from ".";

export const mechanizePreviewDockerContainer = async (
	application: ApplicationNested,
	previewDeploymentId: string,
) => {
	const deployed = await mechanizeDockerContainer(
		{ ...application, gpuCount: 0 },
		(mutate) => withPreviewDeploymentLock(previewDeploymentId, mutate),
	);
	return deployed !== false;
};
