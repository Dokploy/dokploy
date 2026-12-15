import { ArrowRightIcon, ServerCogIcon, ServerIcon } from "lucide-react";

interface Props {
	onHaveServer: () => void;
	onNeedServer: () => void;
}

const OPTIONS = [
	{
		id: "have",
		icon: ServerIcon,
		title: "I have a server",
		description: "Connect it with one command.",
		time: "~2 min",
		action: "Connect my server",
	},
	{
		id: "need",
		icon: ServerCogIcon,
		title: "I need a server",
		description:
			"Get one from Hostinger, Hetzner, DigitalOcean or any provider.",
		time: "~5 min",
		action: "Help me get one",
	},
] as const;

export const ServerPathCards = ({ onHaveServer, onNeedServer }: Props) => (
	<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
		{OPTIONS.map((option) => (
			<button
				key={option.id}
				type="button"
				onClick={option.id === "have" ? onHaveServer : onNeedServer}
				className="group flex flex-col gap-6 rounded-xl border border-v2-line bg-v2-surface p-5 text-left transition-colors hover:border-v2-line-2 hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			>
				<div className="flex items-start justify-between">
					<span className="flex size-9 items-center justify-center rounded-lg border border-v2-line bg-v2-bg">
						<option.icon className="size-[18px] text-v2-muted" aria-hidden />
					</span>
					<span className="font-mono-v2 text-[11px] text-v2-faint">
						{option.time}
					</span>
				</div>
				<div className="flex flex-col gap-1">
					<p className="text-sm font-medium">{option.title}</p>
					<p className="text-[13px] leading-relaxed text-v2-muted">
						{option.description}
					</p>
				</div>
				<span className="flex items-center gap-1.5 text-[13px] text-v2-muted transition-colors group-hover:text-v2-text">
					{option.action}
					<ArrowRightIcon className="size-3.5 transition-transform group-hover:translate-x-0.5" />
				</span>
			</button>
		))}
	</div>
);
