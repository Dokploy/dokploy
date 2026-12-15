import { CheckIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Logo } from "~/components/shared/logo";
import { cn } from "~/lib/utils";

export interface ShellStep {
	id: string;
	title: string;
	onSelect?: () => void;
}

interface Props {
	steps: ShellStep[];
	currentIndex: number;
	onSkip?: () => void;
	skipLabel?: string;
	children: ReactNode;
}

export const OnboardingShell = ({
	steps,
	currentIndex,
	onSkip,
	skipLabel = "Skip all",
	children,
}: Props) => (
	<div className="fixed inset-0 z-50 overflow-y-auto bg-v2-bg text-v2-text">
		<div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(color-mix(in_srgb,var(--v2-text)_14%,transparent)_1px,transparent_1px)] bg-size-[22px_22px] mask-[radial-gradient(ellipse_60%_100%_at_50%_0%,black_10%,transparent_100%)]" />
		<header className="sticky top-0 z-10 border-b border-v2-line bg-v2-bg/85 backdrop-blur-md">
			<div className="mx-auto flex h-14 max-w-5xl items-center gap-6 px-6">
				<div className="flex shrink-0 items-center gap-2">
					<Logo className="size-6" />
					<span className="text-sm font-semibold tracking-tight">Dokploy</span>
				</div>
				<ol className="hidden flex-1 items-center justify-center gap-2 md:flex">
					{steps.map((step, index) => {
						const isDone = index < currentIndex;
						const isCurrent = index === currentIndex;
						const content = (
							<>
								<span
									className={cn(
										"flex size-[18px] items-center justify-center rounded-full border text-[10px] tabular-nums",
										isCurrent &&
											"border-v2-text bg-v2-text font-semibold text-v2-bg",
										isDone && "border-v2-line-2 text-v2-text",
										!isCurrent && !isDone && "border-v2-line-2 text-v2-faint",
									)}
								>
									{isDone ? <CheckIcon className="size-2.5" /> : index + 1}
								</span>
								{step.title}
							</>
						);
						return (
							<Fragment key={step.id}>
								{index > 0 && (
									<span
										className={cn(
											"h-px w-6 shrink-0",
											isDone || isCurrent ? "bg-v2-muted/60" : "bg-v2-line-2",
										)}
									/>
								)}
								<li
									aria-current={isCurrent ? "step" : undefined}
									className={cn(
										"text-[13px] whitespace-nowrap",
										isCurrent ? "text-v2-text" : "text-v2-muted",
									)}
								>
									{isDone && step.onSelect ? (
										<button
											type="button"
											onClick={step.onSelect}
											className="flex items-center gap-2 transition-colors hover:text-v2-text"
										>
											{content}
										</button>
									) : (
										<span className="flex items-center gap-2">{content}</span>
									)}
								</li>
							</Fragment>
						);
					})}
				</ol>
				<span className="flex-1 text-[13px] text-v2-muted md:hidden">
					Step {currentIndex + 1} of {steps.length}
				</span>
				<div className="flex shrink-0 justify-end md:w-[120px]">
					{onSkip && (
						<button
							type="button"
							onClick={onSkip}
							className="text-[13px] text-v2-muted transition-colors hover:text-v2-text"
						>
							{skipLabel}
						</button>
					)}
				</div>
			</div>
		</header>
		<main className="relative mx-auto w-full max-w-3xl px-6 pt-14 pb-20 max-sm:pt-8">
			{children}
		</main>
	</div>
);
