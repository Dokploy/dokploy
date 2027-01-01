import { editedServiceIconSchema } from "@dokploy/server/utils/project-icon-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { PenBoxIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AppIdField } from "~/components/dashboard/shared/app-id-field";
import { ServiceIconField } from "~/components/dashboard/shared/service-icon-field";
import { BillingLink } from "~/components/shared/alert-block";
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

const updateApplicationSchema = (savedIcon: string) =>
	z.object({
		name: z.string().min(1, {
			message: "Name is required",
		}),
		description: z.string().optional(),
		icon: editedServiceIconSchema(savedIcon),
	});

type UpdateApplication = z.infer<ReturnType<typeof updateApplicationSchema>>;

interface Props {
	applicationId: string;
}

export const UpdateApplication = ({ applicationId }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const utils = api.useUtils();
	const { mutateAsync, error, isError, isPending } =
		api.application.update.useMutation();
	const { data } = api.application.one.useQuery(
		{
			applicationId,
		},
		{
			enabled: !!applicationId,
		},
	);
	const form = useForm<UpdateApplication>({
		defaultValues: {
			description: data?.description ?? "",
			icon: data?.icon ?? "",
			name: data?.name ?? "",
		},
		resolver: zodResolver(updateApplicationSchema(data?.icon ?? "")),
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

	const onSubmit = async (formData: UpdateApplication) => {
		await mutateAsync({
			name: formData.name,
			applicationId: applicationId,
			description: formData.description || "",
			icon: formData.icon === (data?.icon ?? "") ? undefined : formData.icon,
		})
			.then(() => {
				toast.success("Application updated successfully");
				utils.application.one.invalidate({ applicationId });
				utils.environment.one.invalidate();
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error updating the Application");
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
					aria-label="Edit application"
				>
					<PenBoxIcon className="size-3.5" />
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Edit application</DialogTitle>
				</DialogHeader>
				{isError && (
					<div className="app-error">
						{error?.message}
						<BillingLink message={error?.message} />
					</div>
				)}

				<div className="grid gap-4">
					<div className="grid items-center gap-4">
						<Form {...form}>
							<form
								onSubmit={form.handleSubmit(onSubmit)}
								id="hook-form-update-application"
								className="grid w-full gap-4 "
							>
								<FormField
									control={form.control}
									name="name"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Name</FormLabel>
											<FormControl>
												<Input placeholder="Frontend" {...field} />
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
											type="application"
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
										form="hook-form-update-application"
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
