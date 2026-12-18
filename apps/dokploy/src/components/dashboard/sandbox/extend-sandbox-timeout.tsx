import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Clock, Save, X } from "lucide-react";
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
import { api } from "~/utils/api";

const schema = z.object({
	minutes: z.number().min(1).max(1440),
});

interface Props {
	sandboxId: string;
	currentTimeoutMs: number;
}

export const ExtendSandboxTimeout = ({
	sandboxId,
	currentTimeoutMs,
}: Props) => {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const { mutateAsync, isPending } = api.sandbox.setTimeout.useMutation();
	const form = useForm<z.infer<typeof schema>>({
		defaultValues: {
			minutes: Math.max(1, Math.round(currentTimeoutMs / 60_000)),
		},
		resolver: zodResolver(schema),
	});

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button variant="outline" size="xs">
					<Clock className="size-3.5" />
					Timeout
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-sm">
				<DialogHeader>
					<DialogTitle>Edit timeout</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="extend-sandbox-form"
						className="grid gap-2"
						onSubmit={form.handleSubmit(async (values) => {
							await mutateAsync({
								sandboxId,
								timeoutMs: Math.round(values.minutes * 60_000),
							})
								.then(async () => {
									toast.success("Timeout updated");
									await utils.sandbox.one.invalidate({ sandboxId });
									await utils.sandbox.list.invalidate();
									setOpen(false);
								})
								.catch(() => toast.error("Error updating the timeout"));
						})}
					>
						<FormField
							control={form.control}
							name="minutes"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Idle timeout (minutes)</FormLabel>
									<FormControl>
										<Input
											type="number"
											min={1}
											step={1}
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
						<p className="text-xs text-muted-foreground">
							Counted from the last activity.
						</p>
					</form>
				</Form>
				<DialogFooter>
					<Button
						variant="secondary"
						type="button"
						onClick={() => setOpen(false)}
					>
						<X />
						Cancel
					</Button>
					<Button
						type="submit"
						form="extend-sandbox-form"
						isLoading={isPending}
						disabled={isPending}
					>
						<Save />
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
