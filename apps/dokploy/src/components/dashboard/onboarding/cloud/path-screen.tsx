import { ChevronRightIcon, ServerCogIcon, ServerIcon } from "lucide-react";
import { OptionRow, OptionRows, ScreenHeading } from "./screen-heading";

interface Props {
	onHaveServer: () => void;
	onNeedServer: () => void;
}

const chevron = (
	<ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
);

export const PathScreen = ({ onHaveServer, onNeedServer }: Props) => (
	<section className="flex flex-col gap-5">
		<ScreenHeading title="Where will your apps run?" />
		<OptionRows>
			<OptionRow
				icon={<ServerIcon className="size-4" />}
				title="I have a server"
				description="~2 min"
				trailing={chevron}
				onClick={onHaveServer}
			/>
			<OptionRow
				icon={<ServerCogIcon className="size-4" />}
				title="I need a server"
				description="~5 min"
				trailing={chevron}
				onClick={onNeedServer}
			/>
		</OptionRows>
	</section>
);
