import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Plus, Save, Trash2, X } from "lucide-react";
import type React from "react";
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
import { useHealthCheckAfterMutation } from "~/hooks/use-health-check-after-mutation";
import { api } from "~/utils/api";

interface Props {
	children: React.ReactNode;
	serverId?: string;
}

const PortSchema = z.object({
	targetPort: z.number().min(1, "Target port is required"),
	publishedPort: z.number().min(1, "Published port is required"),
	protocol: z.enum(["tcp", "udp", "sctp"]),
});

const TraefikPortsSchema = z.object({
	ports: z.array(PortSchema),
});

type TraefikPortsForm = z.infer<typeof TraefikPortsSchema>;

export const ManageTraefikPorts = ({ children, serverId }: Props) => {
	const [open, setOpen] = useState(false);

	const form = useForm<TraefikPortsForm>({
		resolver: zodResolver(TraefikPortsSchema),
		defaultValues: {
			ports: [],
		},
	});

	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "ports",
	});

	const { data: currentPorts, refetch: refetchPorts } =
		api.settings.getTraefikPorts.useQuery({
			serverId,
		});

	const { mutateAsync: updatePorts, isPending } =
		api.settings.updateTraefikPorts.useMutation();

	const {
		execute: executeWithHealthCheck,
		isExecuting: isHealthCheckExecuting,
	} = useHealthCheckAfterMutation({
		initialDelay: 5000,
		successMessage: "Ports updated successfully",
		onSuccess: () => {
			refetchPorts();
			setOpen(false);
		},
	});

	useEffect(() => {
		if (currentPorts) {
			form.reset({
				ports: currentPorts.map((port) => ({
					...port,
					protocol: port.protocol as "tcp" | "udp" | "sctp",
				})),
			});
		}
	}, [currentPorts, form]);

	const handleAddPort = () => {
		append({ targetPort: 0, publishedPort: 0, protocol: "tcp" });
	};

	const onSubmit = async (data: TraefikPortsForm) => {
		try {
			await executeWithHealthCheck(() =>
				updatePorts({
					serverId,
					additionalPorts: data.ports,
				}),
			);
			setOpen(false);
		} catch (error) {
			toast.error((error as Error).message || "Error updating Traefik ports");
		}
	};

	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				{children}
			</button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className="sm:max-w-xl">
					<DialogHeader>
						<DialogTitle>Additional port mappings</DialogTitle>
					</DialogHeader>
					<Form {...form}>
						<form
							onSubmit={form.handleSubmit(onSubmit)}
							className="flex flex-col gap-4"
						>
							{fields.length === 0 ? (
								<p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
									No additional ports. Traefik only publishes 80 and 443.
								</p>
							) : (
								<div className="flex flex-col gap-3">
									{fields.map((field, index) => (
										<div
											key={field.id}
											className="grid grid-cols-[1fr_1fr_6.5rem_auto] items-end gap-3"
										>
											<FormField
												control={form.control}
												name={`ports.${index}.publishedPort`}
												render={({ field }) => (
													<FormItem>
														{index === 0 && <FormLabel>Published</FormLabel>}
														<FormControl>
															<Input
																type="number"
																{...field}
																onChange={(e) => {
																	const value = e.target.value;
																	field.onChange(
																		value === "" ? undefined : Number(value),
																	);
																}}
																value={field.value || ""}
																placeholder="8443"
															/>
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name={`ports.${index}.targetPort`}
												render={({ field }) => (
													<FormItem>
														{index === 0 && <FormLabel>Target</FormLabel>}
														<FormControl>
															<Input
																type="number"
																{...field}
																onChange={(e) => {
																	const value = e.target.value;
																	field.onChange(
																		value === "" ? undefined : Number(value),
																	);
																}}
																value={field.value || ""}
																placeholder="8443"
															/>
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name={`ports.${index}.protocol`}
												render={({ field }) => (
													<FormItem>
														{index === 0 && <FormLabel>Protocol</FormLabel>}
														<Select
															onValueChange={field.onChange}
															defaultValue={field.value}
														>
															<FormControl>
																<SelectTrigger>
																	<SelectValue />
																</SelectTrigger>
															</FormControl>
															<SelectContent>
																{["tcp", "udp", "sctp"].map((protocol) => (
																	<SelectItem key={protocol} value={protocol}>
																		{protocol.toUpperCase()}
																	</SelectItem>
																))}
															</SelectContent>
														</Select>
														<FormMessage />
													</FormItem>
												)}
											/>
											<Button
												type="button"
												variant="ghost"
												size="icon"
												aria-label="Remove mapping"
												onClick={() => remove(index)}
												className="text-muted-foreground hover:text-destructive"
											>
												<Trash2 className="size-4" />
											</Button>
										</div>
									))}
								</div>
							)}
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={handleAddPort}
								className="self-start"
							>
								<Plus className="size-4" />
								Add mapping
							</Button>
							<p className="text-xs text-yellow-600 dark:text-yellow-500">
								Saving recreates the Traefik container, which may briefly
								interrupt your applications.
							</p>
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
									isLoading={isPending || isHealthCheckExecuting}
								>
									<Save />
									Save
								</Button>
							</DialogFooter>
						</form>
					</Form>
				</DialogContent>
			</Dialog>
		</>
	);
};

export default ManageTraefikPorts;
