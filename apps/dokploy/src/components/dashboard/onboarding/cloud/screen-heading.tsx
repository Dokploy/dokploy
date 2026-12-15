import type { ReactNode } from "react";

interface Props {
	eyebrow: ReactNode;
	title: ReactNode;
	children?: ReactNode;
}

export const ScreenHeading = ({ eyebrow, title, children }: Props) => (
	<div className="flex flex-col gap-2">
		<span className="flex items-center gap-2 font-mono-v2 text-[11px] uppercase tracking-[0.12em] text-v2-faint">
			{eyebrow}
		</span>
		<h1 className="text-2xl font-semibold tracking-[-0.02em] text-v2-text sm:text-[28px] sm:leading-tight">
			{title}
		</h1>
		{children && (
			<p className="max-w-xl text-sm leading-relaxed text-v2-muted">
				{children}
			</p>
		)}
	</div>
);

export const BackLink = ({ onClick }: { onClick: () => void }) => (
	<button
		type="button"
		onClick={onClick}
		className="w-fit text-[13px] text-v2-muted transition-colors hover:text-v2-text"
	>
		← Back
	</button>
);
