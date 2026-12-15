import type { ReactNode } from "react";
import { AuthBackdrop } from "~/components/layouts/auth-backdrop";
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
	wide?: boolean;
	children: ReactNode;
}

export const OnboardingShell = ({
	steps,
	currentIndex,
	onSkip,
	wide,
	children,
}: Props) => (
	<div className="fixed inset-0 z-50 bg-v2-bg text-v2-text">
		<div className="absolute inset-0 overflow-hidden">
			<AuthBackdrop />
		</div>
		<div className="relative h-full overflow-y-auto">
			<main className="flex min-h-full items-start justify-center px-4 py-10 sm:items-center sm:py-16">
				<div
					className={cn(
						"auth-card normal-nums flex w-full flex-col gap-6 rounded-xl border border-v2-line-2 bg-v2-surface/90 p-6 shadow-[0_24px_60px_-28px_rgba(0,0,0,0.45)] backdrop-blur-md sm:p-8",
						wide ? "max-w-[760px]" : "max-w-[560px]",
					)}
				>
					<div className="flex flex-col gap-4">
						<div className="flex items-center justify-between gap-4">
							<Logo className="size-7" />
							<div className="flex items-center gap-3 text-xs">
								<span className="text-v2-faint tabular-nums">
									{currentIndex + 1}/{steps.length}
								</span>
								{onSkip && (
									<button
										type="button"
										onClick={onSkip}
										className="rounded-md border border-v2-line-2 px-2 py-1 text-v2-muted transition-colors hover:bg-foreground/[0.05] hover:text-v2-text"
									>
										Skip
									</button>
								)}
							</div>
						</div>
						<ol
							className="grid gap-1.5"
							style={{ gridTemplateColumns: `repeat(${steps.length}, 1fr)` }}
						>
							{steps.map((step, index) => {
								const reached = index <= currentIndex;
								const canGoBack = index < currentIndex && !!step.onSelect;
								return (
									<li
										key={step.id}
										aria-current={index === currentIndex ? "step" : undefined}
									>
										<button
											type="button"
											disabled={!canGoBack}
											onClick={step.onSelect}
											aria-label={step.title}
											title={step.title}
											className="flex h-3 w-full items-center disabled:cursor-default"
										>
											<span
												className={cn(
													"h-1 w-full rounded-full transition-colors",
													reached ? "bg-v2-text" : "bg-v2-line-2",
													canGoBack && "hover:bg-v2-muted",
												)}
											/>
										</button>
									</li>
								);
							})}
						</ol>
					</div>
					{children}
				</div>
			</main>
		</div>
	</div>
);
