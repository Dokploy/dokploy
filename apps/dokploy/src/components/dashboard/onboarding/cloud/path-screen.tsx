import { ScreenHeading } from "./screen-heading";
import { ServerPathCards } from "./server-path-cards";

interface Props {
	onHaveServer: () => void;
	onNeedServer: () => void;
	onSkip: () => void;
}

export const PathScreen = ({ onHaveServer, onNeedServer, onSkip }: Props) => (
	<section className="flex flex-col gap-8">
		<ScreenHeading
			eyebrow="Infrastructure"
			title="Where should Dokploy deploy your apps?"
		>
			Dokploy runs your apps on a server you own. Pick what fits you.
		</ScreenHeading>
		<ServerPathCards onHaveServer={onHaveServer} onNeedServer={onNeedServer} />
		<p className="text-[13px] text-v2-muted">
			Not ready yet?{" "}
			<button
				type="button"
				onClick={onSkip}
				className="text-v2-text underline-offset-4 hover:underline"
			>
				Look around first
			</button>
			. Nothing can be deployed until a server is connected.
		</p>
	</section>
);
