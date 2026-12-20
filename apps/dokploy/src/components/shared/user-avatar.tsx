import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { isSolidColorAvatar } from "~/lib/avatar-utils";
import { getFallbackAvatarInitials } from "~/lib/utils";

export function UserAvatar({
	image,
	name,
	className,
}: {
	image?: string | null;
	name: string;
	className?: string;
}) {
	return (
		<Avatar className={className}>
			{image && !isSolidColorAvatar(image) && (
				<AvatarImage src={image} alt="" className="object-cover" />
			)}
			<AvatarFallback
				style={{
					backgroundColor: isSolidColorAvatar(image)
						? (image ?? "")
						: undefined,
				}}
			>
				{isSolidColorAvatar(image) ? "" : getFallbackAvatarInitials(name)}
			</AvatarFallback>
		</Avatar>
	);
}
