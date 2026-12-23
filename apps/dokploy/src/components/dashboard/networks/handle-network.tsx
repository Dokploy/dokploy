"use client";

import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

// Only bridge and overlay can be created: "host"/"none" are Docker
// singletons and macvlan/ipvlan need driver options we don't expose.
const networkDriverEnum = ["bridge", "overlay"] as const;

const ipamConfigEntrySchema = z.object({
	subnet: z.string().optional(),
	ipRange: z.string().optional(),
	gateway: z.string().optional(),
});

const networkFormSchema = z
	.object({
		name: z.string().min(1, "Name is required"),
		driver: z.enum(networkDriverEnum),
		internal: z.boolean(),
		attachable: z.boolean(),
		encrypted: z.boolean(),
		enableIPv4: z.boolean(),
		enableIPv6: z.boolean(),
		mtu: z
			.string()
			.refine(
				(value) =>
					value === "" ||
					(/^\d+$/.test(value) && +value >= 68 && +value <= 65535),
				{ message: "MTU must be a number between 68 and 65535" },
			),
		ipamDriver: z.string().optional(),
		ipamConfig: z.array(ipamConfigEntrySchema),
	})
	.superRefine((input, ctx) => {
		if (!input.enableIPv4 && !input.enableIPv6) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["enableIPv4"],
				message: "IPv4 or IPv6 must be enabled",
			});
		}
		for (const [index, entry] of input.ipamConfig.entries()) {
			if (!entry.subnet && (entry.gateway || entry.ipRange)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["ipamConfig", index, "subnet"],
					message: "Gateway and IP range require a subnet",
				});
			}
		}
	});

type NetworkFormValues = z.infer<typeof networkFormSchema>;

const defaultValues: NetworkFormValues = {
	name: "",
	driver: "bridge",
	internal: false,
	attachable: false,
	encrypted: false,
	enableIPv4: true,
	enableIPv6: false,
	mtu: "",
	ipamDriver: "",
	ipamConfig: [],
};

const toggleOptions = [
	{
		name: "internal",
		label: "Internal",
		description: "No outbound access.",
	},
	{
		name: "attachable",
		label: "Attachable",
		description: "Containers can join (overlay).",
	},
	{
		name: "encrypted",
		label: "Encrypted",
		description:
			"Encrypt data traffic between nodes using IPsec (overlay networks only).",
	},
	{
		name: "enableIPv4",
		label: "IPv4",
		description: "",
	},
	{
		name: "enableIPv6",
		label: "IPv6",
		description: "",
	},
] as const;

interface HandleNetworkProps {
	/** Target server; undefined creates on the local Dokploy server */
	serverId?: string;
	children?: React.ReactNode;
}

// Docker networks are immutable, so this dialog only creates them;
// changing a network means deleting and recreating it.
export const HandleNetwork = ({ serverId, children }: HandleNetworkProps) => {
	const [isOpen, setIsOpen] = useState(false);
	const utils = api.useUtils();

	const { mutateAsync, isPending } = api.network.create.useMutation();

	const form = useForm<NetworkFormValues>({
		resolver: zodResolver(networkFormSchema),
		defaultValues,
	});

	const ipamConfigFieldArray = useFieldArray({
		control: form.control,
		name: "ipamConfig",
	});

	const onSubmit = async (data: NetworkFormValues) => {
		try {
			await mutateAsync({
				name: data.name,
				driver: data.driver,
				serverId,
				internal: data.internal,
				attachable: data.attachable,
				encrypted: data.encrypted,
				enableIPv4: data.enableIPv4,
				enableIPv6: data.enableIPv6,
				mtu: data.mtu ? Number(data.mtu) : undefined,
				ipam: {
					driver: data.ipamDriver || undefined,
					config: data.ipamConfig,
				},
			});

			toast.success("Network created");
			await utils.network.all.invalidate();
			setIsOpen(false);
			form.reset(defaultValues);
		} catch (error) {
			toast.error("Error creating network", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	const trigger = children ?? (
		<Button size="xs">
			<Plus className="size-3.5" />
			Add network
		</Button>
	);

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Add network</DialogTitle>
				</DialogHeader>
				<p className="-mt-2 text-xs text-muted-foreground">
					Networks can't be edited after creation.
				</p>
				<Form {...form}>
					<form
						onSubmit={form.handleSubmit(onSubmit)}
						className="flex w-full flex-col gap-5"
					>
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="my-network" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="driver"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Driver</FormLabel>
										<Select
											onValueChange={(
												val: (typeof networkDriverEnum)[number],
											) => {
												field.onChange(val);
												if (val !== "overlay") {
													form.setValue("attachable", false);
													form.setValue("encrypted", false);
												}
											}}
											value={field.value}
										>
											<FormControl>
												<SelectTrigger>
													<SelectValue placeholder="Select driver" />
												</SelectTrigger>
											</FormControl>
											<SelectContent>
												{networkDriverEnum.map((d) => (
													<SelectItem key={d} value={d}>
														{d}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<div className="grid grid-cols-1 divide-border rounded-lg border border-border sm:grid-cols-2 [&>*:nth-child(n+3)]:border-t [&>*:nth-child(even)]:sm:border-l">
							{toggleOptions.map((option) => (
								<FormField
									key={option.name}
									control={form.control}
									name={option.name}
									render={({ field }) => (
										<FormItem className="flex flex-row items-center justify-between gap-3 space-y-0 border-border px-4 py-3">
											<div className="min-w-0">
												<FormLabel>{option.label}</FormLabel>
												{option.description && (
													<p className="text-xs text-muted-foreground">
														{option.description}
													</p>
												)}
											</div>
											<FormControl>
												<Switch
													disabled={
														(option.name === "attachable" ||
															option.name === "encrypted") &&
														form.watch("driver") !== "overlay"
													}
													checked={field.value}
													onCheckedChange={field.onChange}
												/>
											</FormControl>
										</FormItem>
									)}
								/>
							))}
						</div>
						<Collapsible className="rounded-lg border border-border">
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									MTU, IPAM, subnets
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="space-y-4 border-t border-border px-4 py-4">
								<div className="grid gap-4 sm:grid-cols-2">
									<FormField
										control={form.control}
										name="mtu"
										render={({ field }) => (
											<FormItem>
												<FormLabel>MTU</FormLabel>
												<FormControl>
													<Input
														placeholder="Docker default"
														inputMode="numeric"
														{...field}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
									<FormField
										control={form.control}
										name="ipamDriver"
										render={({ field }) => (
											<FormItem>
												<FormLabel>IPAM driver</FormLabel>
												<FormControl>
													<Input {...field} placeholder="default" />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								</div>
								<div className="space-y-2">
									<FormLabel>Subnets</FormLabel>
									{ipamConfigFieldArray.fields.map((field, index) => (
										<div key={field.id} className="flex flex-wrap gap-2">
											<FormField
												control={form.control}
												name={`ipamConfig.${index}.subnet`}
												render={({ field: f }) => (
													<FormItem className="min-w-[140px] flex-1">
														<FormControl>
															<Input {...f} placeholder="172.20.0.0/16" />
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name={`ipamConfig.${index}.ipRange`}
												render={({ field: f }) => (
													<FormItem className="min-w-[120px] flex-1">
														<FormControl>
															<Input {...f} placeholder="IP range" />
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name={`ipamConfig.${index}.gateway`}
												render={({ field: f }) => (
													<FormItem className="min-w-[120px] flex-1">
														<FormControl>
															<Input {...f} placeholder="Gateway" />
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<Button
												type="button"
												variant="outline"
												size="icon"
												aria-label="Remove IPAM config"
												onClick={() => ipamConfigFieldArray.remove(index)}
											>
												<Trash2 className="size-4" />
											</Button>
										</div>
									))}
									<Button
										type="button"
										variant="ghost"
										size="xs"
										onClick={() =>
											ipamConfigFieldArray.append({
												subnet: "",
												ipRange: "",
												gateway: "",
											})
										}
									>
										<Plus className="size-3.5" />
										Add subnet
									</Button>
								</div>
							</CollapsibleContent>
						</Collapsible>
						<DialogFooter>
							<Button
								type="button"
								variant="secondary"
								onClick={() => setIsOpen(false)}
							>
								Cancel
							</Button>
							<Button type="submit" isLoading={isPending}>
								<Plus />
								Create
							</Button>
						</DialogFooter>
					</form>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
