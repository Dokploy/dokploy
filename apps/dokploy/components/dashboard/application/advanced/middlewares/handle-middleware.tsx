import type { MiddlewareType } from "@dokploy/server/db/schema";
import { PenBoxIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { stringify } from "yaml";
import { AlertBlock } from "@/components/shared/alert-block";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/utils/api";
import {
	type FieldValues,
	middlewareDefinitions,
	toConfig,
	toValues,
} from "./middleware-fields";

interface Props {
	applicationId: string;
	middleware?: {
		middlewareId: string;
		name: string;
		type: MiddlewareType;
		config: Record<string, unknown>;
	};
	children?: React.ReactNode;
}

const types = Object.keys(middlewareDefinitions) as MiddlewareType[];

export const HandleMiddleware = ({
	applicationId,
	middleware,
	children,
}: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const [name, setName] = useState("");
	const [type, setType] = useState<MiddlewareType>("rateLimit");
	const [values, setValues] = useState<FieldValues>({});

	const utils = api.useUtils();
	const create = api.middleware.create.useMutation();
	const update = api.middleware.update.useMutation();
	const mutation = middleware ? update : create;

	const definition = middlewareDefinitions[type];
	const config = toConfig(type, values);

	const onOpenChange = (open: boolean) => {
		if (open) {
			setName(middleware?.name ?? "");
			setType(middleware?.type ?? "rateLimit");
			setValues(middleware ? toValues(middleware.type, middleware.config) : {});
		}
		setIsOpen(open);
	};

	const onTypeChange = (value: MiddlewareType) => {
		setType(value);
		setValues({});
	};

	const setValue = (path: string, value: string | boolean) =>
		setValues((prev) => ({ ...prev, [path]: value }));

	const onSubmit = async () => {
		if (!name.trim()) {
			toast.error("Name is required");
			return;
		}
		if (Object.keys(config).length === 0) {
			toast.error("Fill at least one field");
			return;
		}
		const promise = middleware
			? update.mutateAsync({
					middlewareId: middleware.middlewareId,
					name,
					type,
					config,
				})
			: create.mutateAsync({ applicationId, name, type, config });

		await promise
			.then(async () => {
				toast.success(middleware ? "Middleware updated" : "Middleware created");
				await utils.application.one.invalidate({ applicationId });
				await utils.application.readTraefikConfig.invalidate({
					applicationId,
				});
				setIsOpen(false);
			})
			.catch(() => {
				toast.error("Error saving the middleware");
			});
	};

	return (
		<Dialog open={isOpen} onOpenChange={onOpenChange}>
			<DialogTrigger asChild>
				{middleware ? (
					<Button
						variant="ghost"
						size="icon"
						className="group hover:bg-blue-500/10"
					>
						<PenBoxIcon className="size-3.5 text-primary group-hover:text-blue-500" />
					</Button>
				) : (
					<Button>{children}</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>Middleware</DialogTitle>
					<DialogDescription>
						Traefik middlewares run on every domain of this application before
						the request reaches it.
					</DialogDescription>
				</DialogHeader>
				{mutation.isError && (
					<AlertBlock type="error">{mutation.error?.message}</AlertBlock>
				)}

				<div className="grid gap-4">
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="grid gap-2">
							<Label>Name</Label>
							<Input
								placeholder="API rate limit"
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
						</div>
						<div className="grid gap-2">
							<Label>Type</Label>
							<Select
								value={type}
								onValueChange={(value) => onTypeChange(value as MiddlewareType)}
								disabled={!!middleware}
							>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{types.map((item) => (
										<SelectItem key={item} value={item}>
											{middlewareDefinitions[item].label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>

					<div className="flex items-center justify-between gap-4 rounded-lg border p-3">
						<span className="text-sm text-muted-foreground">
							{definition.description}
						</span>
						<Button
							variant="secondary"
							size="sm"
							onClick={() => setValues(definition.example)}
						>
							Use example
						</Button>
					</div>

					{definition.fields.map((field) => {
						const value = values[field.path];
						if (field.kind === "boolean") {
							return (
								<div
									key={field.path}
									className="flex items-center justify-between rounded-lg border p-3"
								>
									<Label>{field.label}</Label>
									<Switch
										checked={value === true}
										onCheckedChange={(checked) => setValue(field.path, checked)}
									/>
								</div>
							);
						}
						const text = typeof value === "string" ? value : "";
						return (
							<div key={field.path} className="grid gap-2">
								<Label>{field.label}</Label>
								{field.kind === "keyValue" ? (
									<Textarea
										placeholder={field.placeholder}
										value={text}
										onChange={(e) => setValue(field.path, e.target.value)}
									/>
								) : (
									<Input
										type={field.kind === "number" ? "number" : "text"}
										placeholder={field.placeholder}
										value={text}
										onChange={(e) => setValue(field.path, e.target.value)}
									/>
								)}
								{(field.description || field.kind === "list") && (
									<span className="text-xs text-muted-foreground">
										{field.description ?? "Separate values with commas."}
									</span>
								)}
							</div>
						);
					})}

					<div className="grid gap-2">
						<Label>Preview</Label>
						<pre className="rounded-lg border bg-muted p-3 text-xs overflow-x-auto">
							{stringify({ [type]: config })}
						</pre>
					</div>
				</div>

				<DialogFooter>
					<Button isLoading={mutation.isPending} onClick={onSubmit}>
						{middleware ? "Update" : "Create"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
