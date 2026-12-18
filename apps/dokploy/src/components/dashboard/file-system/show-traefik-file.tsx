import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Loader2, Lock, LockOpen, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CodeEditor } from "~/components/shared/code-editor";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "~/components/ui/form";
import { api } from "~/utils/api";
import { validateAndFormatYAML } from "../application/advanced/traefik/update-traefik-config";

const UpdateServerMiddlewareConfigSchema = z.object({
	traefikConfig: z.string(),
});

type UpdateServerMiddlewareConfig = z.infer<
	typeof UpdateServerMiddlewareConfigSchema
>;

interface Props {
	path: string;
	serverId?: string;
}

export const ShowTraefikFile = ({ path, serverId }: Props) => {
	const {
		data,
		refetch,
		isLoading: isLoadingFile,
	} = api.settings.readTraefikFile.useQuery(
		{
			path,
			serverId,
		},
		{
			enabled: !!path,
		},
	);
	const [canEdit, setCanEdit] = useState(true);
	const [skipYamlValidation, setSkipYamlValidation] = useState(false);

	const { mutateAsync, isPending, error, isError } =
		api.settings.updateTraefikFile.useMutation();

	const form = useForm<UpdateServerMiddlewareConfig>({
		defaultValues: {
			traefikConfig: "",
		},
		disabled: canEdit,
		resolver: zodResolver(UpdateServerMiddlewareConfigSchema),
	});

	useEffect(() => {
		form.reset({
			traefikConfig: data || "",
		});
	}, [form, form.reset, data]);

	const onSubmit = async (data: UpdateServerMiddlewareConfig) => {
		if (!skipYamlValidation) {
			const { valid, error } = validateAndFormatYAML(data.traefikConfig);
			if (!valid) {
				form.setError("traefikConfig", {
					type: "manual",
					message: error || "Invalid YAML",
				});
				return;
			}
		}
		form.clearErrors("traefikConfig");
		await mutateAsync({
			traefikConfig: data.traefikConfig,
			path,
			serverId,
		})
			.then(async () => {
				toast.success("Traefik config Updated");
				refetch();
			})
			.catch(() => {
				toast.error("Error updating the Traefik config");
			});
	};

	return (
		<Form {...form}>
			<form
				onSubmit={form.handleSubmit(onSubmit)}
				className="flex h-full flex-col"
			>
				<div className="flex items-center gap-2 border-b border-border px-3 py-2">
					<span
						className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
						title={path}
					>
						{path.split("/traefik/").pop()}
					</span>
					<Button
						type="button"
						variant="ghost"
						size="xs"
						className="text-muted-foreground"
						onClick={() => setCanEdit(!canEdit)}
					>
						{canEdit ? (
							<Lock className="size-3.5" />
						) : (
							<LockOpen className="size-3.5" />
						)}
						{canEdit ? "Unlock" : "Lock"}
					</Button>
					<Button
						size="xs"
						isLoading={isPending}
						disabled={canEdit || isLoadingFile}
						type="submit"
					>
						<Save />
						Save
					</Button>
				</div>
				{isError && (
					<p className="border-b border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
						{error?.message}
					</p>
				)}
				{isLoadingFile ? (
					<div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
						<Loader2 className="size-4 animate-spin" />
						Loading file
					</div>
				) : (
					<FormField
						control={form.control}
						name="traefikConfig"
						render={({ field }) => (
							<FormItem className="flex-1">
								<FormControl>
									<CodeEditor
										lineWrapping
										wrapperClassName="h-[540px] font-mono"
										placeholder={
											"http:\n  routers:\n    my-router:\n      rule: Host(`example.com`)\n      service: my-service"
										}
										{...field}
									/>
								</FormControl>
								<FormMessage className="px-3" />
							</FormItem>
						)}
					/>
				)}
				<label
					htmlFor="skip-yaml-validation"
					className="flex cursor-pointer items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground"
				>
					<Checkbox
						id="skip-yaml-validation"
						checked={skipYamlValidation}
						onCheckedChange={(checked) =>
							setSkipYamlValidation(checked === true)
						}
					/>
					Skip YAML validation (needed for Go templates like{" "}
					<code>{"{{range}}"}</code>)
				</label>
			</form>
		</Form>
	);
};
