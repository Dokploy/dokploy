import { ArrowUpRightIcon, ChevronRight } from "lucide-react";
import { Button } from "~/components/ui/button";
import { SERVER_PROVIDERS, SERVER_REQUIREMENTS } from "~/lib/onboarding";
import { cn } from "~/lib/utils";
import {
	BackLink,
	OptionRow,
	OptionRows,
	ScreenHeading,
} from "./screen-heading";
import { trackOnboarding } from "./track";

const OTHER = "other";

const initials = (name: string) => {
	const capitals = name.match(/[A-Z]/g) ?? [];
	return capitals.length > 1 ? capitals.slice(0, 2).join("") : name.slice(0, 2);
};

const Radio = ({ selected }: { selected: boolean }) => (
	<span
		aria-hidden
		className={cn(
			"flex size-4 shrink-0 items-center justify-center rounded-full border",
			selected ? "border-foreground" : "border-border",
		)}
	>
		{selected && <span className="size-2 rounded-full bg-foreground" />}
	</span>
);

interface Props {
	provider: string;
	onProviderChange: (provider: string) => void;
	onBack: () => void;
	onContinue: () => void;
}

export const ProviderScreen = ({
	provider,
	onProviderChange,
	onBack,
	onContinue,
}: Props) => {
	const current = SERVER_PROVIDERS.find((item) => item.id === provider);

	return (
		<section className="flex flex-col gap-5">
			<BackLink onClick={onBack} />
			<ScreenHeading title="Pick a provider">
				{SERVER_REQUIREMENTS.join(" · ")}
			</ScreenHeading>

			<OptionRows>
				{SERVER_PROVIDERS.map((item) => (
					<OptionRow
						key={item.id}
						icon={
							<span className="font-sans text-[10px] font-semibold uppercase">
								{initials(item.name)}
							</span>
						}
						title={item.name}
						description={item.offer || undefined}
						selected={provider === item.id}
						trailing={<Radio selected={provider === item.id} />}
						onClick={() => onProviderChange(item.id)}
					/>
				))}
				<OptionRow
					title="Another provider"
					selected={provider === OTHER}
					trailing={<Radio selected={provider === OTHER} />}
					onClick={() => onProviderChange(OTHER)}
				/>
			</OptionRows>

			<div className="flex flex-col gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<Button onClick={onContinue}>
						Continue
						<ChevronRight />
					</Button>
					{current && (
						<Button variant="outline" asChild>
							<a
								href={current.url}
								target="_blank"
								rel="noreferrer"
								onClick={() =>
									trackOnboarding("provider_link_clicked", {
										provider: current.id,
									})
								}
							>
								Open {current.name}
								<ArrowUpRightIcon className="size-3.5" />
							</a>
						</Button>
					)}
				</div>
			</div>
		</section>
	);
};
