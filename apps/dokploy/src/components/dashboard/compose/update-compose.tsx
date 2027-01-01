import { editedServiceIconSchema } from "@dokploy/server/utils/project-icon-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { PenBoxIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AppIdField } from "~/components/dashboard/shared/app-id-field";
import { ServiceIconField } from "~/components/dashboard/shared/service-icon-field";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";

const updateComposeSchema = (savedIcon: string) =>
	z.object({
		name: z.string().min(1, {
			message: "Name is required",
		}),
		description: z.string().optional(),
		icon: editedServiceIconSchema(savedIcon),
	});

type UpdateCompose = z.infer<ReturnType<typeof updateComposeSchema>>;

interface Props {
	composeId: string;
}

export const UpdateCompose = ({ composeId }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const utils = api.useUtils();
	const { mutateAsync, error, isError, isPending } =
		api.compose.update.useMutation();
	const { data } = api.compose.one.useQuery(
		{
			composeId,
		},
		{
			enabled: !!composeId,
		},
	);
	const form = useForm<UpdateCompose>({
		defaultValues: {
			description: data?.description ?? "",
			icon: data?.icon ?? "",
			name: data?.name ?? "",
		},
		resolver: zodResolver(updateComposeSchema(data?.icon ?? "")),
	});
	useEffect(() => {
		// Also on opening, so changes that were cancelled don't come back.
		if (data && isOpen) {
			form.reset({
				description: data.description ?? "",
				icon: data.icon ?? "",
				name: data.name,
			});
		}
	}, [data, isOpen, form, form.reset]);

	const onSubmit = async (formData: UpdateCompose) => {
		await mutateAsync({
			name: formData.name,
			composeId: composeId,
			description: formData.description || "",
			icon: formData.icon === (data?.icon ?? "") ? undefined : formData.icon,
		})
			.then(() => {
				toast.success("Compose updated successfully");
				utils.compose.one.invalidate({
					composeId: composeId,
				});
				utils.environment.one.invalidate();
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error updating the Compose");
			})
			.finally(() => {});
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="size-8 text-muted-foreground"
					aria-label="Edit compose"
				>
					<PenBoxIcon className="size-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Edit compose</DialogTitle>
				</DialogHeader>
				{isError && <AlertBlock type="error">{error?.message}</AlertBlock>}

				<div className="grid gap-4">
					<div className="grid items-center gap-4">
						<Form {...form}>
							<form
								onSubmit={form.handleSubmit(onSubmit)}
								id="hook-form-update-compose"
								className="grid w-full gap-4 "
							>
								<FormField
									control={form.control}
									name="name"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Name</FormLabel>
											<FormControl>
												<Input placeholder="Name" {...field} />
											</FormControl>

											<FormMessage />
										</FormItem>
									)}
								/>
								<FormField
									control={form.control}
									name="description"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Description</FormLabel>
											<FormControl>
												<Textarea
													placeholder="Optional"
													className="resize-none"
													{...field}
												/>
											</FormControl>

											<FormMessage />
										</FormItem>
									)}
								/>
								<FormField
									control={form.control}
									name="icon"
									render={({ field }) => (
										<ServiceIconField
											type="compose"
											value={field.value}
											onChange={field.onChange}
										/>
									)}
								/>
								<AppIdField appName={data?.appName} />
								<DialogFooter>
									<Button
										type="button"
										variant="secondary"
										onClick={() => setIsOpen(false)}
									>
										Cancel
									</Button>
									<Button
										isLoading={isPending}
										form="hook-form-update-compose"
										type="submit"
									>
										Save
									</Button>
								</DialogFooter>
							</form>
						</Form>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
