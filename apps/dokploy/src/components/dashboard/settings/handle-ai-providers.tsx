"use client";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus, Save, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

const Schema = z.object({
	providers: z.array(
		z.object({
			name: z.string().min(1, { message: "Name is required" }),
			apiUrl: z.string().url({ message: "Please enter a valid URL" }),
		}),
	),
});

type Schema = z.infer<typeof Schema>;

export const HandleAiProviders = () => {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const { data: providers } = api.ai.getCustomProviders.useQuery();
	const { mutateAsync, isPending } = api.ai.saveCustomProviders.useMutation();

	const form = useForm<Schema>({
		resolver: zodResolver(Schema),
		defaultValues: {
			providers: [],
		},
	});

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "providers",
	});

	useEffect(() => {
		if (open) {
			form.reset({ providers: providers ?? [] });
		}
	}, [open, providers, form]);

	const onSubmit = async (data: Schema) => {
		try {
			await mutateAsync({ providers: data.providers });
			await utils.ai.getCustomProviders.invalidate();
			toast.success("Presets saved");
			setOpen(false);
		} catch (error) {
			toast.error("Failed to save presets", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button variant="outline" size="xs">
					Presets
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Provider presets</DialogTitle>
				</DialogHeader>
				<p className="text-xs text-muted-foreground">
					Your own providers, like an internal LLM gateway. Once you add one,
					only these can be used.
				</p>
				<Form {...form}>
					<form
						id="hook-form-ai-presets"
						onSubmit={form.handleSubmit(onSubmit)}
						className="flex flex-col gap-2"
					>
						{fields.length === 0 ? (
							<p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">
								No presets. The built-in providers are used.
							</p>
						) : (
							fields.map((fieldItem, index) => (
								<div key={fieldItem.id} className="flex items-start gap-2">
									<FormField
										control={form.control}
										name={`providers.${index}.name`}
										render={({ field }) => (
											<FormItem className="flex-1">
												<FormControl>
													<Input placeholder="Internal LLM" {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
									<FormField
										control={form.control}
										name={`providers.${index}.apiUrl`}
										render={({ field }) => (
											<FormItem className="flex-[2]">
												<FormControl>
													<Input
														placeholder="https://llm.internal.company/v1"
														{...field}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
									<Button
										type="button"
										variant="ghost"
										size="icon"
										className="text-muted-foreground hover:text-destructive"
										aria-label="Remove"
										onClick={() => remove(index)}
									>
										<Trash2 className="size-3.5" />
									</Button>
								</div>
							))
						)}
						<Button
							type="button"
							variant="ghost"
							size="xs"
							className="self-start text-muted-foreground"
							onClick={() => append({ name: "", apiUrl: "" })}
						>
							<Plus className="size-3.5" />
							Add preset
						</Button>
					</form>
				</Form>
				<DialogFooter>
					<Button
						type="button"
						variant="secondary"
						onClick={() => setOpen(false)}
					>
						<X />
						Cancel
					</Button>
					<Button
						type="submit"
						form="hook-form-ai-presets"
						isLoading={isPending}
					>
						<Save />
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
