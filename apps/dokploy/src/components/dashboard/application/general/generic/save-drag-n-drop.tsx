import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { FileArchive, TrashIcon } from "lucide-react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { CancelSourceButton } from "~/components/shared/source-picker";
import { Button } from "~/components/ui/button";
import { Dropzone } from "~/components/ui/dropzone";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";
import { type UploadFile, uploadFileSchema } from "~/utils/schema";

interface Props {
	applicationId: string;
}

export const SaveDragNDrop = ({ applicationId }: Props) => {
	const { data, refetch } = api.application.one.useQuery({ applicationId });

	const { mutateAsync, isPending } =
		api.application.dropDeployment.useMutation();

	const form = useForm({
		defaultValues: { dropBuildPath: "" },
		resolver: zodResolver(uploadFileSchema),
	});

	useEffect(() => {
		if (data) {
			form.reset({
				dropBuildPath: data.dropBuildPath || "",
			});
		}
	}, [
		data?.applicationId,
		form,
		form.reset,
		form.formState.isSubmitSuccessful,
	]);
	const zip = form.watch("zip");

	const onSubmit = async (values: UploadFile) => {
		const formData = new FormData();

		formData.append("zip", values.zip);
		formData.append("applicationId", applicationId);
		if (values.dropBuildPath) {
			formData.append("dropBuildPath", values.dropBuildPath);
		}

		await mutateAsync(formData)
			.then(async () => {
				toast.success("Deployment saved");
				await refetch();
			})
			.catch(() => {
				toast.error("Error saving the deployment");
			});
	};

	return (
		<Form {...form}>
			<form
				onSubmit={form.handleSubmit(onSubmit)}
				className="flex flex-col gap-4"
			>
				<div className="grid md:grid-cols-2 gap-4 ">
					<div className="md:col-span-2 space-y-4">
						<FormField
							control={form.control}
							name="dropBuildPath"
							render={({ field }) => (
								<FormItem className="w-full ">
									<FormLabel>Build path</FormLabel>
									<FormControl>
										<Input {...field} placeholder="/" />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="zip"
							render={({ field }) => (
								<FormItem className="w-full ">
									<FormLabel>Zip file</FormLabel>
									<FormControl>
										<Dropzone
											ref={field.ref}
											name={field.name}
											onBlur={field.onBlur}
											dropMessage="Drop a .zip or click to browse"
											hint="The archive is extracted and built like a repository"
											accept=".zip"
											onChange={(e) => {
												if (e instanceof FileList) {
													field.onChange(e[0]);
												} else {
													field.onChange(e);
												}
											}}
										/>
									</FormControl>
									<FormMessage />
									{zip instanceof File && (
										<div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
											<FileArchive className="size-4 shrink-0 text-muted-foreground" />
											<span className="min-w-0 flex-1 truncate text-sm">
												{zip.name}
											</span>
											<span className="text-xs text-muted-foreground tabular-nums">
												{(zip.size / 1024 / 1024).toFixed(1)} MB
											</span>
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground"
												aria-label="Remove file"
												onClick={() => field.onChange(null)}
											>
												<TrashIcon className="size-3.5" />
											</Button>
										</div>
									)}
								</FormItem>
							)}
						/>
					</div>
				</div>

				<div className="flex flex-row justify-end gap-2">
					<CancelSourceButton />
					<Button
						type="submit"
						className="w-fit"
						isLoading={isPending}
						disabled={!zip || isPending}
					>
						Deploy
					</Button>
				</div>
			</form>
		</Form>
	);
};
