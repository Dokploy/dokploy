import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { CodeEditor } from "~/components/shared/code-editor";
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
import { TabIndicator } from "~/components/ui/tab-indicator";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

interface Props {
	serviceId: string;
	serviceType:
		| "application"
		| "compose"
		| "libsql"
		| "mariadb"
		| "mongo"
		| "mysql"
		| "postgres"
		| "redis";
	refetch: () => void;
	children?: React.ReactNode;
}

const mountSchema = z.object({
	mountPath: z.string().min(1, "Mount path required"),
});

const mySchema = z.discriminatedUnion("type", [
	z
		.object({
			type: z.literal("bind"),
			hostPath: z.string().min(1, "Host path required"),
		})
		.merge(mountSchema),
	z
		.object({
			type: z.literal("volume"),
			volumeName: z
				.string()
				.min(1, "Volume name required")
				.regex(
					/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
					"Invalid volume name. Use letters, numbers, '._-' and start with a letter/number.",
				),
		})
		.merge(mountSchema),
	z
		.object({
			type: z.literal("file"),
			filePath: z.string().min(1, "File path required"),
			content: z.string().optional(),
		})
		.merge(mountSchema),
]);

type AddMount = z.infer<typeof mySchema>;

export const AddVolumes = ({
	serviceId,
	serviceType,
	refetch,
	children = "Add volume",
}: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const { mutateAsync } = api.mounts.create.useMutation();
	const form = useForm<AddMount>({
		defaultValues: {
			type: serviceType === "compose" ? "file" : "bind",
			hostPath: "",
			mountPath: serviceType === "compose" ? "/" : "",
		},
		resolver: zodResolver(mySchema),
	});
	const type = form.watch("type");

	useEffect(() => {
		form.reset();
	}, [form, form.reset, form.formState.isSubmitSuccessful]);

	const onSubmit = async (data: AddMount) => {
		if (data.type === "bind") {
			await mutateAsync({
				serviceId,
				hostPath: data.hostPath,
				mountPath: data.mountPath,
				type: data.type,
				serviceType,
			})
				.then(() => {
					toast.success("Mount Created");
					setIsOpen(false);
				})
				.catch(() => {
					toast.error("Error creating the Bind mount");
				});
		} else if (data.type === "volume") {
			await mutateAsync({
				serviceId,
				volumeName: data.volumeName,
				mountPath: data.mountPath,
				type: data.type,
				serviceType,
			})
				.then(() => {
					toast.success("Mount Created");
					setIsOpen(false);
				})
				.catch(() => {
					toast.error("Error creating the Volume mount");
				});
		} else if (data.type === "file") {
			await mutateAsync({
				serviceId,
				content: data.content,
				mountPath: data.mountPath,
				filePath: data.filePath,
				type: data.type,
				serviceType,
			})
				.then(() => {
					toast.success("Mount Created");
					setIsOpen(false);
				})
				.catch(() => {
					toast.error("Error creating the File mount");
				});
		}

		refetch();
	};

	const kinds = [
		{ value: "bind", label: "Bind mount", hidden: serviceType === "compose" },
		{ value: "volume", label: "Volume", hidden: serviceType === "compose" },
		{ value: "file", label: "File" },
	] as const;

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button size="xs">
					<Plus className="size-3.5" />
					{children}
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl" resizeKey={type}>
				<DialogHeader>
					<DialogTitle>Add mount</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-volume"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						{serviceType !== "compose" && (
							<FormField
								control={form.control}
								name="type"
								render={({ field }) => (
									<div className="relative isolate flex w-fit gap-1 rounded-lg border border-border p-1">
										{kinds
											.filter((kind) => !("hidden" in kind && kind.hidden))
											.map((kind) => (
												<button
													key={kind.value}
													type="button"
													aria-pressed={field.value === kind.value}
													onClick={() => field.onChange(kind.value)}
													className={cn(
														"flex h-8 items-center rounded-md px-3 text-sm transition-colors",
														field.value === kind.value
															? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
															: "text-muted-foreground hover:bg-foreground/5",
													)}
												>
													{kind.label}
												</button>
											))}
										<TabIndicator variant="segment" />
									</div>
								)}
							/>
						)}
						{type === "bind" && (
							<FormField
								control={form.control}
								name="hostPath"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Host path</FormLabel>
										<FormControl>
											<Input placeholder="/opt/data" {...field} />
										</FormControl>
										<p className="text-xs text-yellow-600 dark:text-yellow-500">
											Must exist on the host, and on every node when using a
											cluster.
										</p>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}
						{type === "volume" && (
							<FormField
								control={form.control}
								name="volumeName"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Volume name</FormLabel>
										<FormControl>
											<Input
												placeholder="my-data"
												{...field}
												value={field.value || ""}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}
						{type === "file" && (
							<>
								<FormField
									control={form.control}
									name="filePath"
									render={({ field }) => (
										<FormItem>
											<FormLabel>File name</FormLabel>
											<FormControl>
												<Input
													placeholder="config.env"
													{...field}
													value={field.value || ""}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
								<FormField
									control={form.control}
									name="content"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Content</FormLabel>
											<FormControl>
												<CodeEditor
													language="properties"
													placeholder={"NODE_ENV=production\nPORT=3000"}
													wrapperClassName="h-64 font-mono"
													{...field}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							</>
						)}
						{serviceType !== "compose" && (
							<FormField
								control={form.control}
								name="mountPath"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Mount path</FormLabel>
										<FormControl>
											<Input placeholder="/app/data" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						)}
					</form>

					<DialogFooter>
						<Button
							type="button"
							variant="secondary"
							onClick={() => setIsOpen(false)}
						>
							Cancel
						</Button>
						<Button
							isLoading={form.formState.isSubmitting}
							form="hook-form-volume"
							type="submit"
						>
							<Plus />
							Add mount
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
