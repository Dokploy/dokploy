import { withPreviewDeploymentLock } from "../../services/preview-deployment";
import { type ApplicationNested, mechanizeDockerContainer } from ".";

export const mechanizePreviewDockerContainer = async (
	application: ApplicationNested,
	previewDeploymentId: string,
) => {
	// Previews run PR code; keep shared groups out.
	const deployed = await mechanizeDockerContainer(
		{ ...application, sharedEnvs: [] },
		(mutate) => withPreviewDeploymentLock(previewDeploymentId, mutate),
	);
	return deployed !== false;
};
