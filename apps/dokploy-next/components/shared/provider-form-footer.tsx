import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ProviderFormFooterProps {
	isDirty: boolean;
	isLoading?: boolean;
	disabled?: boolean;
	submitLabel?: string;
}

export const ProviderFormFooter = ({
	isDirty,
	isLoading = false,
	disabled = false,
	submitLabel = "Save",
}: ProviderFormFooterProps) => {
	return (
		<div className="flex w-full items-center justify-end gap-3">
			{isDirty && (
				<span
					role="status"
					className="flex items-center gap-1.5 text-sm text-yellow-500"
				>
					<AlertCircle className="size-4 shrink-0" />
					<span>You have unsaved changes</span>
				</span>
			)}
			<Button
				isLoading={isLoading}
				disabled={disabled}
				type="submit"
				className="w-fit"
			>
				{submitLabel}
			</Button>
		</div>
	);
};
