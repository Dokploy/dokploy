import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useSettingsForm } from "~/components/dashboard/project/settings-drafts";
import { CodeEditor } from "~/components/shared/code-editor";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "~/components/ui/form";
import { api } from "~/utils/api";
import { validateAndFormatYAML } from "../../application/advanced/traefik/update-traefik-config";

interface Props {
	composeId: string;
}

const AddComposeFile = z.object({
	composeFile: z.string().superRefine((value, ctx) => {
		const { valid, error } = validateAndFormatYAML(value);
		if (!valid) {
			ctx.addIssue({ code: "custom", message: error || "Invalid YAML" });
		}
	}),
});

type AddComposeFile = z.infer<typeof AddComposeFile>;

export const ComposeFileEditor = ({ composeId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canUpdate = permissions?.service.create ?? false;
	const utils = api.useUtils();
	const { data, refetch } = api.compose.one.useQuery(
		{
			composeId,
		},
		{ enabled: !!composeId },
	);

	const { mutateAsync } = api.compose.update.useMutation();

	const form = useForm<AddComposeFile>({
		defaultValues: {
			composeFile: "",
		},
		resolver: zodResolver(AddComposeFile),
	});

	const onSubmit = async (data: AddComposeFile) => {
		await mutateAsync({
			composeId,
			composeFile: data.composeFile,
			composePath: "./docker-compose.yml",
			sourceType: "raw",
		});
		await Promise.all([
			refetch(),
			utils.compose.getConvertedCompose.invalidate({ composeId }),
		]);
	};

	useSettingsForm({
		label: "Compose file",
		form,
		saved: data && { composeFile: data.composeFile || "" },
		onSubmit,
		adopt: data?.sourceType !== "raw" && !!data?.composeFile,
		enabled: canUpdate,
	});

	return (
		<>
			<div className="w-full flex flex-col gap-4 ">
				<div className="flex items-center justify-between">
					<div>
						<h3 className="text-lg font-medium">Compose File</h3>
						<p className="text-sm text-muted-foreground">
							Configure your Docker Compose file for this service.
						</p>
					</div>
				</div>
				<Form {...form}>
					<form
						id="hook-form-save-compose-file"
						onSubmit={(e) => e.preventDefault()}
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
												disabled={!canUpdate}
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
			</div>
		</>
	);
};
