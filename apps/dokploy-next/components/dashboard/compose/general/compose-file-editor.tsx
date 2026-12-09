import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CodeEditor } from "@/components/shared/code-editor";
import { Button } from "@/components/ui/button";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "@/components/ui/form";
import { useUnsavedChangesWarning } from "@/hooks/use-provider-form";
import { resetFormAfterSave } from "@/lib/provider-form";
import { api } from "@/utils/api";
import { validateAndFormatYAML } from "../../application/advanced/traefik/update-traefik-config";

interface Props {
	composeId: string;
	onDirtyChange?: (isDirty: boolean) => void;
}

const AddComposeFile = z.object({
	composeFile: z.string(),
});

type AddComposeFile = z.infer<typeof AddComposeFile>;

export const ComposeFileEditor = ({ composeId, onDirtyChange }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canUpdate = permissions?.service.create ?? false;
	const utils = api.useUtils();
	const { data, refetch } = api.compose.one.useQuery(
		{
			composeId,
		},
		{ enabled: !!composeId },
	);

	const { mutateAsync, isPending } = api.compose.update.useMutation();
	const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

	const form = useForm<AddComposeFile>({
		defaultValues: {
			composeFile: "",
		},
		resolver: zodResolver(AddComposeFile),
	});

	const composeFile = form.watch("composeFile");
	// Subscribe to isDirty so data refetches never overwrite newer in-flight edits.
	const { isDirty } = form.formState;

	useEffect(() => {
		if (data && !isDirty && !form.formState.isDirty) {
			form.reset({
				composeFile: data.composeFile || "",
			});
		}
	}, [form, data]);

	useEffect(() => {
		if (data?.composeFile !== undefined) {
			setHasUnsavedChanges(composeFile !== data.composeFile);
		}
	}, [composeFile, data?.composeFile]);

	useUnsavedChangesWarning({
		isDirty: hasUnsavedChanges,
		onDirtyChange,
	});

	const onSubmit = async (submittedData: AddComposeFile) => {
		const { valid, error } = validateAndFormatYAML(submittedData.composeFile);
		if (!valid) {
			form.setError("composeFile", {
				type: "manual",
				message: error || "Invalid YAML",
			});
			return;
		}

		form.clearErrors("composeFile");
		await mutateAsync({
			composeId,
			composeFile: submittedData.composeFile,
			composePath: "./docker-compose.yml",
			sourceType: "raw",
		})
			.then(async () => {
				toast.success("Compose config Updated");
				const hasNewerEdits = resetFormAfterSave(form, submittedData);
				setHasUnsavedChanges(hasNewerEdits);
				refetch();
				await utils.compose.getConvertedCompose.invalidate({
					composeId,
				});
			})
			.catch(() => {
				toast.error("Error updating the Compose config");
			});
	};

	// Add keyboard shortcut for Ctrl+S/Cmd+S
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.code === "KeyS" && !isPending) {
				e.preventDefault();
				form.handleSubmit(onSubmit)();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [form, onSubmit, isPending]);

	return (
		<>
			<div className="w-full flex flex-col gap-4 ">
				<div className="flex items-center justify-between">
					<div>
						<h3 className="text-lg font-medium">Compose File</h3>
						<p className="text-sm text-muted-foreground">
							Configure your Docker Compose file for this service.
							{hasUnsavedChanges && (
								<span className="text-yellow-500 ml-2">
									(You have unsaved changes)
								</span>
							)}
						</p>
					</div>
				</div>
				<Form {...form}>
					<form
						id="hook-form-save-compose-file"
						onSubmit={form.handleSubmit(onSubmit)}
						className="w-full relative space-y-4"
					>
						<FormField
							control={form.control}
							name="composeFile"
							render={({ field }) => (
								<FormItem className="overflow-auto">
									<FormControl className="">
										<div className="flex flex-col gap-4 w-full outline-hidden focus:outline-hidden overflow-auto">
											<CodeEditor
												// disabled
												language="yaml"
												value={field.value}
												className="font-mono"
												wrapperClassName="compose-file-editor"
												placeholder={`version: '3'
services:
    web:
    image: nginx
    ports:
        - "80:80"
    
    `}
												onChange={(value) => {
													field.onChange(value);
												}}
											/>
										</div>
									</FormControl>
									<pre>
										<FormMessage />
									</pre>
								</FormItem>
							)}
						/>
					</form>
				</Form>
				<div className="flex justify-between flex-col lg:flex-row gap-2">
					<div className="w-full flex flex-col lg:flex-row gap-4 items-end" />
					{canUpdate && (
						<Button
							type="submit"
							form="hook-form-save-compose-file"
							isLoading={isPending}
							className="lg:w-fit w-full"
						>
							Save
						</Button>
					)}
				</div>
			</div>
		</>
	);
};
