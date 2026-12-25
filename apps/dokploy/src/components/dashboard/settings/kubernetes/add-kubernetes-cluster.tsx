import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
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
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";

const schema = z.object({
	name: z.string().trim().min(1, "Name is required"),
	apiServer: z.url({
		protocol: /^https$/,
		error: "Enter an https URL",
	}),
	caData: z.string().trim().min(1, "CA certificate is required"),
	token: z.string().trim().min(1, "Token is required"),
	namespace: z.string().trim().min(1, "Namespace is required"),
});

export const AddKubernetesCluster = () => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);
	const create = api.kubernetesCluster.create.useMutation();
	const form = useForm<z.infer<typeof schema>>({
		defaultValues: {
			name: "",
			apiServer: "",
			caData: "",
			token: "",
			namespace: "default",
		},
		resolver: zodResolver(schema),
	});

	const onSubmit = async (values: z.infer<typeof schema>) => {
		await create
			.mutateAsync(values)
			.then(() => {
				toast.success("Cluster connected");
				utils.kubernetesCluster.all.invalidate();
				form.reset();
				setIsOpen(false);
			})
			.catch(() => {});
	};

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				<Button size="xs">
					<Plus className="size-3.5" />
					Add cluster
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Add cluster</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="add-kubernetes-cluster"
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
										<Input placeholder="production" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="apiServer"
							render={({ field }) => (
								<FormItem>
									<FormLabel>API server</FormLabel>
									<FormControl>
										<Input placeholder="https://10.0.0.1:6443" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="caData"
							render={({ field }) => (
								<FormItem>
									<FormLabel>CA certificate (base64)</FormLabel>
									<FormControl>
										<Textarea
											placeholder="certificate-authority-data from your kubeconfig"
											className="h-24 font-mono"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="token"
							render={({ field }) => (
								<FormItem>
									<FormLabel>ServiceAccount token</FormLabel>
									<FormControl>
										<Input type="password" autoComplete="off" {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="namespace"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Namespace</FormLabel>
									<FormControl>
										<Input {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						{create.error && (
							<p className="app-error">{create.error.message}</p>
						)}
					</form>
				</Form>
				<DialogFooter>
					<Button
						type="button"
						variant="secondary"
						onClick={() => setIsOpen(false)}
					>
						Cancel
					</Button>
					<Button
						type="submit"
						form="add-kubernetes-cluster"
						isLoading={create.isPending}
					>
						<Plus />
						Add cluster
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
