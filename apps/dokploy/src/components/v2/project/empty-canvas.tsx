import { CreateServiceMenu } from "./create-service-menu";

interface Props {
	environmentId: string;
	environmentName?: string;
	projectName?: string;
}

export const EmptyCanvas = ({
	environmentId,
	environmentName,
	projectName,
}: Props) => (
	<div className="absolute inset-0 flex items-center justify-center p-6">
		<div className="v2-fade-up flex w-[640px] max-w-full flex-col gap-5 border border-v2-border bg-v2-surface/90 p-7 backdrop-blur-sm rounded-lg">
			<span className="v2-label">
				{projectName} · {environmentName} · empty
			</span>
			<h2 className="text-[28px] font-medium tracking-[-0.03em]">
				What do you want to deploy?
			</h2>
			<p className="text-sm leading-relaxed text-v2-muted">
				Start with one service: an application from Git or a Docker image, a
				database, a Docker Compose stack, a template, or an import. Add more
				services to this canvas afterwards.
			</p>
			<div>
				<CreateServiceMenu
					environmentId={environmentId}
					projectName={projectName}
					align="start"
				/>
			</div>
		</div>
	</div>
);
