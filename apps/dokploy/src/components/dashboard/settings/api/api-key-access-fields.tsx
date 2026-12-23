import {
	type ApiKeyAccess,
	apiKeyCapabilitiesSchema,
	apiKeyResourcesSchema,
} from "@dokploy/server/lib/api-key-access";
import { useFormContext } from "react-hook-form";
import { z } from "zod";
import { EnterpriseFeatureLocked } from "~/components/proprietary/enterprise-feature-gate";
import { HandleCustomRole } from "~/components/proprietary/roles/manage-custom-roles";
import {
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";
import { CapabilityFields } from "../users/capability-fields";
import { ApiKeyResourcePicker } from "./api-key-resource-picker";

type AccessType = ApiKeyAccess["type"] | "full";

export const API_KEY_ACCESS_LABELS: Record<AccessType, string> = {
	full: "Full access",
	readOnly: "Read-only",
	custom: "Custom",
	role: "Custom role",
};

const ACCESS_TITLES: Record<AccessType, string> = {
	...API_KEY_ACCESS_LABELS,
	custom: "Choose permissions",
	role: "Use a role",
};

const ACCESS_DESCRIPTIONS: Record<AccessType, string> = {
	full: "Everything you can do in the organization.",
	readOnly: "View services, deployments and logs. Secrets stay hidden.",
	custom: "Work on services, plus the capabilities you pick.",
	role: "The permissions of one of your organization's roles.",
};

const ACCESS_TYPES = Object.keys(API_KEY_ACCESS_LABELS) as AccessType[];

export const apiKeyAccessFormSchema = z
	.object({
		type: z.enum(["full", "readOnly", "custom", "role"]),
		capabilities: apiKeyCapabilitiesSchema.required(),
		role: z.string(),
		limitResources: z.boolean(),
		resources: apiKeyResourcesSchema,
	})
	.refine(({ type, role }) => type !== "role" || role, {
		path: ["role"],
		message: "Role is required",
	})
	.refine(
		({ type, limitResources, resources }) =>
			type === "full" ||
			!limitResources ||
			resources.accessedProjects.length > 0,
		{ path: ["resources"], message: "Select at least one project" },
	);

type AccessFormValues = z.infer<typeof apiKeyAccessFormSchema>;

export const defaultApiKeyAccess: AccessFormValues = {
	type: "full",
	capabilities: apiKeyCapabilitiesSchema.parse({}),
	role: "",
	limitResources: false,
	resources: {
		accessedProjects: [],
		accessedEnvironments: [],
		accessedServices: [],
	},
};

export const toApiKeyAccess = (
	values: AccessFormValues,
): ApiKeyAccess | undefined => {
	const resources = values.limitResources ? values.resources : null;
	switch (values.type) {
		case "full":
			return undefined;
		case "readOnly":
			return { type: "readOnly", resources };
		case "custom":
			return { type: "custom", capabilities: values.capabilities, resources };
		case "role":
			return { type: "role", role: values.role, resources };
	}
};

const RoleField = () => {
	const form = useFormContext<{ access: AccessFormValues }>();
	const { data: isLicensed, isPending } =
		api.licenseKey.haveValidLicenseKey.useQuery();
	const { data: roles, refetch } = api.customRole.all.useQuery(undefined, {
		enabled: !!isLicensed,
	});
	const { data: member } = api.user.get.useQuery();
	const canCreateRoles = member?.role === "owner" || member?.role === "admin";

	if (isPending) return null;
	if (!isLicensed) {
		return (
			<EnterpriseFeatureLocked
				compact
				title="Custom roles on API keys"
				description="Give a key exactly the permissions of a custom role with an Enterprise license."
			/>
		);
	}

	return (
		<FormField
			control={form.control}
			name="access.role"
			render={({ field }) => (
				<FormItem>
					<div className="flex min-h-7 items-center justify-between gap-4">
						<FormLabel>Role</FormLabel>
						{canCreateRoles && (
							<HandleCustomRole
								onSuccess={async (role) => {
									await refetch();
									field.onChange(role);
								}}
							/>
						)}
					</div>
					<Select
						value={field.value}
						onValueChange={field.onChange}
						disabled={!roles?.length}
					>
						<FormControl>
							<SelectTrigger>
								<SelectValue
									placeholder={
										roles?.length === 0 ? "No roles yet" : "Select a role"
									}
								/>
							</SelectTrigger>
						</FormControl>
						<SelectContent>
							{roles?.map(({ role }) => (
								<SelectItem key={role} value={role}>
									{role}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<FormDescription>
						Changes to the role apply to the key right away.
					</FormDescription>
					<FormMessage />
				</FormItem>
			)}
		/>
	);
};

const ResourcesField = () => {
	const form = useFormContext<{ access: AccessFormValues }>();
	const limitResources = form.watch("access.limitResources");

	return (
		<div className="flex flex-col gap-3">
			<FormField
				control={form.control}
				name="access.limitResources"
				render={({ field }) => (
					<FormItem className="flex flex-row items-center justify-between gap-4">
						<div className="flex flex-col gap-0.5">
							<FormLabel>Limit to specific projects</FormLabel>
							<FormDescription>
								Otherwise the key reaches every project you can.
							</FormDescription>
						</div>
						<FormControl>
							<Switch checked={field.value} onCheckedChange={field.onChange} />
						</FormControl>
					</FormItem>
				)}
			/>
			{limitResources && (
				<FormField
					control={form.control}
					name="access.resources"
					render={({ field, fieldState }) => (
						<FormItem>
							<ApiKeyResourcePicker
								value={field.value}
								onChange={field.onChange}
							/>
							{fieldState.error && <FormMessage />}
						</FormItem>
					)}
				/>
			)}
		</div>
	);
};

interface Props {
	/** Projects and roles are only listed for the active organization. */
	isActiveOrganization: boolean;
}

export const ApiKeyAccessFields = ({ isActiveOrganization }: Props) => {
	const form = useFormContext<{ access: AccessFormValues }>();
	const type = form.watch("access.type");

	return (
		<div className="flex flex-col gap-5">
			<FormField
				control={form.control}
				name="access.type"
				render={({ field }) => (
					<FormItem>
						<FormLabel>Permissions</FormLabel>
						<FormControl>
							<RadioGroup
								value={field.value}
								onValueChange={field.onChange}
								className="sm:grid-cols-2"
							>
								{ACCESS_TYPES.map((option) => (
									<label
										key={option}
										htmlFor={`access-${option}`}
										className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-data-checked:border-primary"
									>
										<RadioGroupItem
											id={`access-${option}`}
											value={option}
											className="mt-0.5"
										/>
										<span className="flex flex-col gap-0.5">
											<span className="text-sm font-medium">
												{ACCESS_TITLES[option]}
											</span>
											<span className="text-xs text-muted-foreground">
												{ACCESS_DESCRIPTIONS[option]}
											</span>
										</span>
									</label>
								))}
							</RadioGroup>
						</FormControl>
					</FormItem>
				)}
			/>
			{type === "custom" && (
				<FormField
					control={form.control}
					name="access.capabilities"
					render={({ field }) => (
						<CapabilityFields
							value={field.value}
							onChange={(name, checked) =>
								field.onChange({ ...field.value, [name]: checked })
							}
						/>
					)}
				/>
			)}
			{type === "role" && isActiveOrganization && <RoleField />}
			{type !== "full" &&
				(isActiveOrganization ? (
					<ResourcesField />
				) : (
					<p className="text-xs text-muted-foreground">
						Switch to this organization to pick its projects and roles.
					</p>
				))}
		</div>
	);
};
