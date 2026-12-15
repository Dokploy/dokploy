import { GitBranchIcon, PuzzleIcon, ServerIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { ScreenHeading } from "../cloud/screen-heading";

interface Props {
	onNext: () => void;
}

const points = [
	{
		icon: GitBranchIcon,
		title: "Deploy from Git or Docker",
		description: "Repo, compose or image",
	},
	{
		icon: PuzzleIcon,
		title: "One-click templates",
		description: "Apps and databases",
	},
	{
		icon: ServerIcon,
		title: "Your own servers",
		description: "No lock-in",
	},
];

export const WelcomeStep = ({ onNext }: Props) => (
	<section className="flex flex-col gap-5">
		<ScreenHeading title="Let's ship your first app">
			A few minutes to a live URL.
		</ScreenHeading>
		<ul className="flex flex-col divide-y divide-v2-line overflow-hidden rounded-lg border border-v2-line">
			{points.map((point) => (
				<li key={point.title} className="flex items-center gap-3 px-3.5 py-3">
					<span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-v2-line bg-v2-bg text-v2-muted">
						<point.icon className="size-4" />
					</span>
					<span className="flex min-w-0 flex-col">
						<span className="text-sm font-medium text-v2-text">
							{point.title}
						</span>
						<span className="text-xs text-v2-muted">{point.description}</span>
					</span>
				</li>
			))}
		</ul>
		<Button onClick={onNext} className="w-fit">
			Get started
		</Button>
	</section>
);
