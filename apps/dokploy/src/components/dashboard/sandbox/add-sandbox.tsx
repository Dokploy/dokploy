import type { SandboxTemplateName } from "@dokploy/server/db/schema";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import {
	ChevronRight,
	Container,
	LayoutTemplate,
	Plus,
	PlusIcon,
} from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { BillingLink } from "~/components/shared/alert-block";
import { SourceKindTabs } from "~/components/shared/source-picker";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";

const schema = z
	.object({
		name: z.string().max(64).optional(),
		source: z.enum(["template", "image"]),
		template: z.string().optional(),
		image: z.string().max(255).optional(),
		cpu: z.number().min(0.1).max(64),
		memoryMb: z.number().int().min(64).max(262_144),
		timeoutMinutes: z.number().min(1).max(1440),
		networkMode: z.enum(["isolated", "internet"]),
		envVars: z.string().optional(),
		runtime: z
			.string()
			.max(64)
			.regex(/^([a-zA-Z0-9][a-zA-Z0-9_.-]*)?$/, "Invalid runtime name")
			.optional(),
	})
	.refine((value) => value.source === "template" || !!value.image?.trim(), {
		message: "Image is required",
		path: ["image"],
	})
	.refine((value) => value.source === "image" || !!value.template, {
		message: "Select a template",
		path: ["template"],
	});

type FormValues = z.infer<typeof schema>;

interface Props {
	serverId?: string;
	onCreated?: (sandboxId: string) => void;
}

export const AddSandbox = ({ serverId, onCreated }: Props) => {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const { data: templates } = api.sandbox.templates.useQuery();
	const { mutateAsync, isPending, error } = api.sandbox.create.useMutation();

	const form = useForm<FormValues>({
		defaultValues: {
			name: "",
			source: "template",
			template: "python",
			image: "",
			cpu: 1,
			memoryMb: 512,
			timeoutMinutes: 5,
			networkMode: "isolated",
			envVars: "",
			runtime: "",
		},
		resolver: zodResolver(schema),
	});
	const source = useWatch({ control: form.control, name: "source" });

	const onSubmit = async (values: FormValues) => {
		try {
			const sandbox = await mutateAsync({
				name: values.name?.trim() || undefined,
				template:
					values.source === "template"
						? (values.template as SandboxTemplateName)
						: undefined,
				image: values.source === "image" ? values.image?.trim() : undefined,
				serverId: serverId ?? null,
				cpu: values.cpu,
				memoryMb: values.memoryMb,
				timeoutMs: Math.round(values.timeoutMinutes * 60_000),
				networkMode: values.networkMode,
				envVars: values.envVars?.trim() || undefined,
				runtime: values.runtime?.trim() || undefined,
			});
			toast.success("Sandbox created");
			await utils.sandbox.list.invalidate();
			setOpen(false);
			form.reset();
			onCreated?.(sandbox.sandboxId);
		} catch {
			toast.error("Error creating the sandbox");
		}
	};

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button size="xs">
					<PlusIcon className="size-3.5" />
					New sandbox
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl" resizeKey={source}>
				<DialogHeader>
					<DialogTitle>Create sandbox</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="add-sandbox-form"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-4"
					>
						<FormField
							control={form.control}
							name="name"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Name</FormLabel>
									<FormControl>
										<Input placeholder="my-sandbox" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

						<div className="grid gap-2">
							<FormField
								control={form.control}
								name="source"
								render={({ field }) => (
									<SourceKindTabs
										value={field.value}
										onChange={field.onChange}
										options={[
											{
												value: "template",
												label: "Template",
												icon: <LayoutTemplate className="size-3.5" />,
											},
											{
												value: "image",
												label: "Custom image",
												icon: <Container className="size-3.5" />,
											},
										]}
									/>
								)}
							/>
							{source === "template" ? (
								<FormField
									control={form.control}
									name="template"
									render={({ field }) => (
										<FormItem>
											<Select
												value={field.value}
												onValueChange={field.onChange}
											>
												<FormControl>
													<SelectTrigger>
														<SelectValue placeholder="Select a template" />
													</SelectTrigger>
												</FormControl>
												<SelectContent>
													{(templates ?? []).map((template) => (
														<SelectItem
															key={template.name}
															value={template.name}
														>
															<span className="capitalize">
																{template.name}
															</span>
															<span className="text-muted-foreground">
																{" "}
																· {template.description}
															</span>
														</SelectItem>
													))}
												</SelectContent>
											</Select>
											<FormMessage />
										</FormItem>
									)}
								/>
							) : (
								<FormField
									control={form.control}
									name="image"
									render={({ field }) => (
										<FormItem>
											<FormControl>
												<Input placeholder="alpine:3.20" {...field} />
											</FormControl>
											<p className="text-xs text-muted-foreground">
												Must include sh and tail.
											</p>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
						</div>

						<div className="grid gap-4 sm:grid-cols-2">
							{(
								[
									["cpu", "CPU cores", "0.1", 0.1],
									["memoryMb", "Memory (MB)", "64", 64],
									["timeoutMinutes", "Idle timeout (min)", "1", 1],
								] as const
							).map(([name, label, step, min]) => (
								<FormField
									key={name}
									control={form.control}
									name={name}
									render={({ field }) => (
										<FormItem>
											<FormLabel>{label}</FormLabel>
											<FormControl>
												<Input
													type="number"
													step={step}
													min={min}
													{...field}
													onChange={(event) =>
														field.onChange(event.target.valueAsNumber)
													}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							))}
							<FormField
								control={form.control}
								name="networkMode"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Network</FormLabel>
										<Select value={field.value} onValueChange={field.onChange}>
											<FormControl>
												<SelectTrigger>
													<SelectValue />
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												<SelectItem value="isolated">Isolated</SelectItem>
												<SelectItem value="internet">
													Internet access
												</SelectItem>
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<Collapsible className="rounded-lg border border-border">
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									Runtime, environment
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="grid gap-4 border-t border-border px-4 py-4">
								<FormField
									control={form.control}
									name="runtime"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Runtime</FormLabel>
											<FormControl>
												<Input
													placeholder="runc"
													className="font-mono"
													{...field}
												/>
											</FormControl>
											<p className="text-xs text-muted-foreground">
												e.g. runsc (gVisor). Must be registered on the server.
											</p>
											<FormMessage />
										</FormItem>
									)}
								/>
								<FormField
									control={form.control}
									name="envVars"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Environment variables</FormLabel>
											<FormControl>
												<Textarea
													placeholder={"KEY=value\nOTHER=value"}
													className="min-h-[80px] font-mono"
													{...field}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							</CollapsibleContent>
						</Collapsible>
					</form>
					{error && (
						<p className="app-error">
							{error.message}
							<BillingLink message={error.message} />
						</p>
					)}
					<DialogFooter>
						<Button
							variant="secondary"
							type="button"
							onClick={() => setOpen(false)}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							form="add-sandbox-form"
							isLoading={isPending}
							disabled={isPending}
						>
							<Plus />
							Create sandbox
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
