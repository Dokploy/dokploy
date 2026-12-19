import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import {
	Form,
	FormControl,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";

const changeRoleSchema = z.object({
	role: z.string().min(1),
});

type ChangeRoleSchema = z.infer<typeof changeRoleSchema>;

interface Props {
	memberId: string;
	currentRole: string;
	userEmail: string;
	onClose?: () => void;
}

export const ChangeRole = ({
	memberId,
	currentRole,
	userEmail,
	onClose,
}: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const handleOpenChange = (open: boolean) => {
		setIsOpen(open);
		if (!open) onClose?.();
	};
	const utils = api.useUtils();

	const { data: customRoles } = api.customRole.all.useQuery(undefined, {
		enabled: isOpen,
	});

	const { mutateAsync, isError, error, isPending } =
		api.organization.updateMemberRole.useMutation();

	const form = useForm<ChangeRoleSchema>({
		defaultValues: {
			role: currentRole,
		},
		resolver: zodResolver(changeRoleSchema),
	});

	useEffect(() => {
		if (isOpen) {
			form.reset({
				role: currentRole,
			});
		}
	}, [form, currentRole, isOpen]);

	const onSubmit = async (data: ChangeRoleSchema) => {
		await mutateAsync({
			memberId,
			role: data.role,
		})
			.then(async () => {
				toast.success("Role updated successfully");
				await utils.user.all.invalidate();
				handleOpenChange(false);
			})
			.catch((error) => {
				toast.error(error?.message || "Error updating role");
			});
	};

	return (
		<Dialog open={isOpen} onOpenChange={handleOpenChange}>
			<DialogTrigger className="" asChild>
				<DropdownMenuItem
					className="w-full cursor-pointer"
					onSelect={(e) => e.preventDefault()}
				>
					<Pencil className="text-muted-foreground" />
					Change role
				</DropdownMenuItem>
			</DialogTrigger>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Change role</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-change-role"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						<FormField
							control={form.control}
							name="role"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Role for {userEmail}</FormLabel>
									<Select
										onValueChange={field.onChange}
										defaultValue={field.value}
									>
										<FormControl>
											<SelectTrigger>
												<SelectValue placeholder="Select a role" />
											</SelectTrigger>
										</FormControl>
										<SelectContent>
											<SelectItem value="admin">Admin</SelectItem>
											<SelectItem value="member">Member</SelectItem>
											{customRoles?.map((customRole) => (
												<SelectItem
													key={customRole.role}
													value={customRole.role}
												>
													{customRole.role}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
									<p className="text-xs text-muted-foreground">
										Admins manage users and settings. Members get only the
										permissions you grant. Ownership can't be transferred here.
									</p>
									<FormMessage />
								</FormItem>
							)}
						/>
						{isError && (
							<p className="app-error">
								{error?.message}
								<BillingLink message={error?.message} />
							</p>
						)}
					</form>
				</Form>

				<DialogFooter>
					<Button
						variant="secondary"
						type="button"
						onClick={() => handleOpenChange(false)}
					>
						Cancel
					</Button>
					<Button
						isLoading={isPending}
						form="hook-form-change-role"
						type="submit"
					>
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
