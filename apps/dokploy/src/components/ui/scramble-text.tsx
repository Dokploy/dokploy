import { useReducedMotion } from "motion/react";
import { Fragment, useEffect, useState } from "react";

const CHARS = "!@#$%^&*()_+-=[]{}|;:,.<>?/~░▒▓█▀▄";
const DURATION = 900;
const REPEAT_EVERY = 8000;
const CHANGE_EVERY = 45;

const randomChar = () => CHARS[Math.floor(Math.random() * CHARS.length)];

const scramble = (text: string, progress: number) => {
	const revealed = Math.floor(progress * text.length);
	return text.replace(/\S/g, (char, index: number) =>
		index < revealed ? char : (randomChar() ?? char),
	);
};

/** Shows the text through random characters, once on load and then every few seconds. */
export const ScrambleText = ({ text }: { text: string }) => {
	const reducedMotion = useReducedMotion();
	const [scrambled, setScrambled] = useState<string | null>(null);

	useEffect(() => {
		if (reducedMotion) return;
		let frame = 0;

		const play = () => {
			cancelAnimationFrame(frame);
			const started = performance.now();
			let changed = Number.NEGATIVE_INFINITY;
			const tick = (now: number) => {
				const progress = (now - started) / DURATION;
				if (progress >= 1) {
					setScrambled(null);
					return;
				}
				if (now - changed >= CHANGE_EVERY) {
					changed = now;
					setScrambled(scramble(text, Math.max(0, progress)));
				}
				frame = requestAnimationFrame(tick);
			};
			frame = requestAnimationFrame(tick);
		};

		play();
		const interval = setInterval(play, REPEAT_EVERY);
		return () => {
			clearInterval(interval);
			cancelAnimationFrame(frame);
			setScrambled(null);
		};
	}, [text, reducedMotion]);

	if (scrambled === null) return text;

	// The real words stay underneath, so line breaks and screen readers don't follow the random characters.
	const words = scrambled.split(" ");
	return text.split(" ").map((word, index) => (
		<Fragment key={index}>
			{index > 0 && " "}
			<span className="relative inline-block max-w-full">
				<span className="opacity-0">{word}</span>
				<span aria-hidden className="absolute inset-0 text-left">
					{words[index]}
				</span>
			</span>
		</Fragment>
	));
};
