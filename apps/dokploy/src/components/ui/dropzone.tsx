import { UploadCloud } from "lucide-react";
import React, { type ChangeEvent, useRef, useState } from "react";
import { cn } from "~/lib/utils";

interface DropzoneProps
	extends Omit<
		React.InputHTMLAttributes<HTMLInputElement>,
		"value" | "onChange"
	> {
	classNameWrapper?: string;
	classNameContent?: string;
	className?: string;
	dropMessage: string;
	hint?: string;
	onChange: (acceptedFiles: FileList | null) => void;
}

export const Dropzone = React.forwardRef<HTMLButtonElement, DropzoneProps>(
	(
		{
			className,
			classNameWrapper,
			classNameContent,
			dropMessage,
			hint,
			onChange,
			...props
		},
		ref,
	) => {
		const inputRef = useRef<HTMLInputElement | null>(null);
		const [dragging, setDragging] = useState(false);

		return (
			<>
				<button
					ref={ref}
					type="button"
					onClick={() => inputRef.current?.click()}
					onDragOver={(e) => {
						e.preventDefault();
						e.stopPropagation();
						setDragging(true);
					}}
					onDragLeave={() => setDragging(false)}
					onDrop={(e) => {
						e.preventDefault();
						e.stopPropagation();
						setDragging(false);
						const { files } = e.dataTransfer;
						if (inputRef.current) {
							inputRef.current.files = files;
							onChange(files);
						}
					}}
					className={cn(
						"flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed border-border px-4 py-6 transition-colors outline-none hover:border-muted-foreground/30 hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring",
						dragging && "border-muted-foreground/30 bg-foreground/[0.06]",
						classNameWrapper,
					)}
				>
					<div
						className={cn(
							"flex flex-col items-center gap-1.5 text-center",
							classNameContent,
						)}
					>
						<span className="flex size-8 items-center justify-center rounded-md border border-border text-muted-foreground">
							<UploadCloud className="size-4" />
						</span>
						<span className="text-sm text-foreground">{dropMessage}</span>
						{hint && (
							<span className="text-xs text-muted-foreground">{hint}</span>
						)}
					</div>
				</button>
				<input
					{...props}
					ref={inputRef}
					type="file"
					className={cn("hidden", className)}
					onChange={(e: ChangeEvent<HTMLInputElement>) => {
						onChange(e.target.files);
						e.target.value = "";
					}}
				/>
			</>
		);
	},
);
