import { Fragment, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { HeaderSlot } from "./header";

export const Breadcrumbs = ({ items }: { items: { label: ReactNode }[] }) => (
	<HeaderSlot>
		<nav
			aria-label="Breadcrumb"
			className="flex min-w-0 items-center gap-2 text-sm"
		>
			{items.map((item, index) => {
				const last = index === items.length - 1;
				return (
					<Fragment key={index}>
						<span
							aria-current={last ? "page" : undefined}
							className={cn(
								"truncate",
								last
									? "font-medium text-foreground"
									: "text-muted-foreground max-sm:hidden",
							)}
						>
							{item.label}
						</span>
						{!last && <BreadcrumbSeparator />}
					</Fragment>
				);
			})}
		</nav>
	</HeaderSlot>
);

export const BreadcrumbSeparator = () => (
	<span
		aria-hidden
		className="flex-none text-muted-foreground/40 max-sm:hidden"
	>
		/
	</span>
);
