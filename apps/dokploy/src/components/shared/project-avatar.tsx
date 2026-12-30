import { useState } from "react";
import { cn } from "~/lib/utils";

interface Props {
	name: string;
	icon?: string | null;
	className?: string;
}

export const ProjectAvatar = ({
	name,
	icon,
	className = "size-10 rounded-md border border-input bg-muted text-[15px] font-medium",
}: Props) => {
	const [failedIcon, setFailedIcon] = useState<string>();

	return (
		<span
			className={cn(
				"flex flex-none items-center justify-center overflow-hidden uppercase",
				className,
			)}
		>
			{icon && icon !== failedIcon ? (
				<img
					src={icon}
					alt=""
					loading="lazy"
					// The host of the icon must not learn which Dokploy page shows it.
					referrerPolicy="no-referrer"
					onError={() => setFailedIcon(icon)}
					className="size-full object-cover"
				/>
			) : (
				name.slice(0, 2)
			)}
		</span>
	);
};
