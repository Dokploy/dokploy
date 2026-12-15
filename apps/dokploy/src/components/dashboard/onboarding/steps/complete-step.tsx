import { useNavigate } from "@tanstack/react-router";
import { BookIcon } from "lucide-react";
import { useEffect, useState } from "react";
import ConfettiExplosion from "react-confetti-explosion";
import { Button } from "~/components/ui/button";
import { ScreenHeading } from "../cloud/screen-heading";

interface Props {
	projectId?: string;
	environmentId?: string;
	onFinish: () => void | Promise<void>;
}

export const CompleteStep = ({ projectId, environmentId, onFinish }: Props) => {
	const navigate = useNavigate();
	const [showConfetti, setShowConfetti] = useState(false);
	const [isFinishing, setIsFinishing] = useState(false);

	useEffect(() => {
		setShowConfetti(true);
	}, []);

	const handleFinish = async () => {
		setIsFinishing(true);
		await onFinish();
		navigate(
			projectId && environmentId
				? {
						to: "/project/$projectId",
						params: { projectId },
						search: { environmentId },
					}
				: { to: "/projects" },
		);
	};

	return (
		<section className="flex flex-col gap-5">
			<div className="pointer-events-none fixed inset-x-0 top-0 flex justify-center">
				{showConfetti && (
					<ConfettiExplosion
						duration={3000}
						force={0.35}
						particleCount={200}
						width={1200}
						zIndex={60}
					/>
				)}
			</div>

			<ScreenHeading title="You're all set">
				Your project is ready.
			</ScreenHeading>

			<div className="flex flex-wrap items-center gap-2">
				<Button isLoading={isFinishing} onClick={handleFinish}>
					Go to my project
				</Button>
				<Button variant="ghost" asChild>
					<a
						href="https://docs.dokploy.com/docs/core"
						target="_blank"
						rel="noopener"
						className="flex items-center gap-1.5"
					>
						<BookIcon className="size-3.5" />
						Read the docs
					</a>
				</Button>
			</div>
		</section>
	);
};
