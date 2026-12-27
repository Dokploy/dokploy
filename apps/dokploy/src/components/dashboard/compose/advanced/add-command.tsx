import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useSettingsForm } from "~/components/dashboard/project/settings-drafts";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

interface Props {
	composeId: string;
}

const AddRedirectSchema = z.object({
	command: z.string(),
	pullImages: z.boolean(),
});

type AddCommand = z.infer<typeof AddRedirectSchema>;

export const AddCommandCompose = ({ composeId }: Props) => {
	const { data } = api.compose.one.useQuery(
		{
			composeId,
		},
		{ enabled: !!composeId },
	);

	const { data: defaultCommand, refetch } =
		api.compose.getDefaultCommand.useQuery(
			{
				composeId,
			},
			{ enabled: !!composeId },
		);

	const utils = api.useUtils();

	const { mutateAsync } = api.compose.update.useMutation();

	const form = useForm<AddCommand>({
		defaultValues: {
			command: "",
			pullImages: false,
		},
		resolver: zodResolver(AddRedirectSchema),
	});

	const onSubmit = async (formData: AddCommand) => {
		await mutateAsync({
			composeId,
			command: formData.command,
			pullImages: formData.pullImages,
		});
		refetch();
		await utils.compose.one.invalidate({
			composeId,
		});
	};

	useSettingsForm({
		label: "Deploy command",
		form,
		saved: data && {
			command: data.command || "",
			pullImages: data.pullImages ?? false,
		},
		onSubmit,
	});

	return (
		<Card>
			<CardHeader>
				<CardTitle>Deploy command</CardTitle>
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				<Form {...form}>
					<form
						onSubmit={(e) => e.preventDefault()}
						className="grid w-full gap-4"
					>
						<div className="flex flex-col gap-4">
							{data?.composeType === "docker-compose" && (
								<FormField
									control={form.control}
									name="pullImages"
									render={({ field }) => (
										<FormItem className="flex flex-row items-center justify-between gap-3 rounded-lg border border-border px-4 py-3">
											<div className="flex min-w-0 flex-col gap-0.5">
												<FormLabel>Pull latest images on deploy</FormLabel>
												<span className="text-xs text-muted-foreground">
													Adds --pull always to the default command.
												</span>
											</div>
											<FormControl>
												<Switch
													checked={field.value}
													onCheckedChange={field.onChange}
												/>
											</FormControl>
										</FormItem>
									)}
								/>
							)}
							<FormField
								control={form.control}
								name="command"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Command</FormLabel>
										<FormControl>
											<Input
												placeholder={defaultCommand || "Custom command"}
												className="font-mono"
												{...field}
											/>
										</FormControl>
										<span className="text-xs text-muted-foreground">
											Leave empty to use the default. Custom commands can break
											logs and monitoring.
										</span>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
					</form>
				</Form>
			</CardContent>
		</Card>
	);
};
