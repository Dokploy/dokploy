import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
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
import { ScreenHeading } from "../cloud/screen-heading";

const schema = z.object({
	name: z.string().min(1, "Name is required"),
	description: z.string().optional(),
});
type Schema = z.infer<typeof schema>;

interface Props {
	onNext: (project: { projectId: string; environmentId: string }) => void;
}

export const ProjectStep = ({ onNext }: Props) => {
	const { mutateAsync, isPending } = api.project.create.useMutation();
	const utils = api.useUtils();

	const form = useForm<Schema>({
		defaultValues: { name: "My First Project", description: "" },
		resolver: zodResolver(schema),
	});

	const onSubmit = async (data: Schema) => {
		try {
			const result = await mutateAsync(data);
			await utils.project.all.invalidate();
			toast.success("Project created");
			onNext({
				projectId: result.project.projectId,
				environmentId: result.environment?.environmentId ?? "",
			});
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error creating the project",
			);
		}
	};

	return (
		<section className="flex flex-col gap-5">
			<ScreenHeading title="Create a project">
				Groups your apps and databases.
			</ScreenHeading>

			<Form {...form}>
				<form
					onSubmit={form.handleSubmit(onSubmit)}
					className="flex flex-col gap-4"
				>
					<FormField
						control={form.control}
						name="name"
						render={({ field }) => (
							<FormItem>
								<FormLabel>Name</FormLabel>
								<FormControl>
									<Input placeholder="My First Project" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<Button type="submit" isLoading={isPending} className="w-fit">
						<Plus />
						Create project
					</Button>
				</form>
			</Form>
		</section>
	);
};
