import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Download, Pencil, Plus } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import {
	sshKeyCreate,
	type sshKeyType,
	sshKeyUpdate,
} from "@/server/db/validations";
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

type SSHKey = z.infer<typeof sshKeyCreate>;

interface Props {
	sshKeyId?: string;
	trigger?: ReactNode;
	onCreated?: (sshKey: { sshKeyId: string; name: string }) => void;
}

export const HandleSSHKeys = ({ sshKeyId, trigger, onCreated }: Props) => {
	const utils = api.useUtils();

	const [isOpen, setIsOpen] = useState(false);

	const { data } = api.sshKey.one.useQuery(
		{
			sshKeyId: sshKeyId || "",
		},
		{
			enabled: !!sshKeyId,
		},
	);

	const { mutateAsync, isError, error, isPending } = sshKeyId
		? api.sshKey.update.useMutation()
		: api.sshKey.create.useMutation();

	const generateMutation = api.sshKey.generate.useMutation();

	const form = useForm<SSHKey>({
		resolver: zodResolver(
			(sshKeyId ? sshKeyUpdate : sshKeyCreate) as typeof sshKeyCreate,
		),
		defaultValues: {
			name: "",
			description: "",
			publicKey: "",
			privateKey: "",
		},
	});

	useEffect(() => {
		if (data) {
			form.reset({
				...data,
				description: data.description ?? "",
			});
		} else {
			form.reset();
		}
	}, [data, form, form.reset]);

	const onSubmit = async (data: SSHKey) => {
		await mutateAsync({
			...data,
			organizationId: "",
			sshKeyId: sshKeyId || "",
		})
			.then(async (created) => {
				toast.success(
					sshKeyId
						? "SSH key updated successfully"
						: "SSH key created successfully",
				);
				await utils.sshKey.all.invalidate();
				if (!sshKeyId && created) onCreated?.(created);
				form.reset();
				setIsOpen(false);
			})
			.catch(() => {
				toast.error(
					sshKeyId
						? "Error updating the SSH key"
						: "Error creating the SSH key",
				);
			});
	};

	const onGenerateSSHKey = (type: z.infer<typeof sshKeyType>) =>
		generateMutation
			.mutateAsync(type)
			.then(async (data) => {
				toast.success("SSH Key Generated");
				form.setValue("privateKey", data.privateKey);
				form.setValue("publicKey", data.publicKey);
			})
			.catch(() => {
				toast.error("Error generating the SSH Key");
			});

	const downloadKey = (content: string, keyType: "private" | "public") => {
		const keyName = form.watch("name");
		const publicKey = form.watch("publicKey");

		const isEd25519 = publicKey.startsWith("ssh-ed25519");
		const defaultName = isEd25519 ? "id_ed25519" : "id_rsa";

		const filename = keyName
			? `${keyName}${sshKeyId ? `_${sshKeyId}` : ""}_${keyType}_${defaultName}${keyType === "public" ? ".pub" : ""}`
			: `${defaultName}${keyType === "public" ? ".pub" : ""}`;
		const blob = new Blob([content], { type: "text/plain" });
		const url = window.URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		window.URL.revokeObjectURL(url);
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{trigger ? (
					trigger
				) : sshKeyId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="xs">
						<Plus className="size-3.5" />
						Add SSH key
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>{sshKeyId ? "Edit SSH key" : "Add SSH key"}</DialogTitle>
				</DialogHeader>
				{isError && (
					<div className="app-error">
						{error?.message}
						<BillingLink message={error?.message} />
					</div>
				)}

				<Form {...form}>
					<form
						id="hook-form-ssh-key"
						className="grid w-full gap-4"
						onSubmit={(e) => {
							// Submit events bubble through the React tree, so without this a key
							// created from inside another form's dialog would submit that form too.
							e.stopPropagation();
							form.handleSubmit(onSubmit)(e);
						}}
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="Personal projects" {...field} />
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
											<Input placeholder="Hetzner VPS" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<FormField
							control={form.control}
							name="privateKey"
							render={({ field }) => (
								<FormItem>
									<div className="flex items-center justify-between gap-2">
										<FormLabel>Private key</FormLabel>
										{!sshKeyId && (
											<div className="flex items-center gap-1 text-xs text-muted-foreground">
												Generate
												{(["rsa", "ed25519"] as const).map((type) => (
													<Button
														key={type}
														type="button"
														variant="outline"
														size="xs"
														disabled={generateMutation.isPending}
														onClick={() => onGenerateSSHKey({ type })}
													>
														{type.toUpperCase()}
													</Button>
												))}
											</div>
										)}
									</div>
									<FormControl>
										<Textarea
											placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
											className="field-sizing-fixed h-32 resize-none break-all font-mono text-xs"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="publicKey"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Public key</FormLabel>
									<FormControl>
										<Input
											placeholder="ssh-ed25519 AAAAC3Nza..."
											className="font-mono text-xs"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
					</form>
				</Form>
				<DialogFooter className="sm:justify-between">
					<div className="flex items-center gap-1">
						{form.watch("privateKey") && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => downloadKey(form.watch("privateKey"), "private")}
							>
								<Download className="size-3.5" />
								Private
							</Button>
						)}
						{form.watch("publicKey") && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => downloadKey(form.watch("publicKey"), "public")}
							>
								<Download className="size-3.5" />
								Public
							</Button>
						)}
					</div>
					<div className="flex items-center gap-2">
						<Button
							type="button"
							variant="secondary"
							onClick={() => setIsOpen(false)}
						>
							Cancel
						</Button>
						<Button
							isLoading={isPending}
							form="hook-form-ssh-key"
							type="submit"
						>
							{!sshKeyId && <Plus />}
							{sshKeyId ? "Save" : "Add SSH key"}
						</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
