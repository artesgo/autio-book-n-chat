import { nameKey } from "./characters";

export type Persona = { personality?: string; description?: string };

// The `Name:` prefix the story parser understands, mirrored from src/story.ts.
const LINE_NAME = /^([\p{L}][\p{L}\p{N} .'’-]{0,38}):\s+/u;
const QUOTE_PAIRS: [string, string][] = [
	['"', '"'],
	["“", "”"],
];
const RULES =
	"Keep the meaning, keep it about the same length, and reply with only the rewritten line: keep the quotes, no labels, commentary or markdown.";

// The line without its speaker prefix: what the model is asked to reword.
export function lineBody(line: string): string {
	return line.replace(LINE_NAME, "").trim();
}

// One reword call: a system instruction plus the bare line.
export function rewordPrompt(body: string, speaker: string | null, persona: Persona) {
	if (!speaker) {
		return {
			system: `You are rewriting one line of narration for a story. ${RULES}`,
			user: body,
		};
	}
	const lines = [
		`You are rewriting one line of dialogue for a story. Rewrite it in the voice of ${speaker}.`,
	];
	if (persona.personality?.trim())
		lines.push(`Personality: ${persona.personality.trim()}`);
	if (persona.description?.trim())
		lines.push(`Description: ${persona.description.trim()}`);
	lines.push(RULES);
	return { system: lines.join("\n"), user: body };
}

// Put a model reply back into the line: keep the `Name:` prefix and the
// original quote style, take only the first non-empty line, and strip a label
// the model echoed anyway. Returns null when there is nothing usable.
export function applyReword(
	line: string,
	reply: string,
	speaker: string | null,
): string | null {
	const first = reply
		.split(/\r?\n/)
		.map((part) => part.trim())
		.find(Boolean);
	if (!first) return null;

	let words = first;
	if (speaker) {
		const echoed = LINE_NAME.exec(words);
		if (echoed && nameKey(echoed[1]) === nameKey(speaker))
			words = words.slice(echoed[0].length).trim();
	}
	words = words.replace(/^["“']+|["”']+$/gu, "").trim();
	if (!words) return null;

	const body = lineBody(line);
	const pair = QUOTE_PAIRS.find(
		([open, close]) => body.startsWith(open) && body.endsWith(close) && body.length > 1,
	);
	const text = pair ? `${pair[0]}${words}${pair[1]}` : words;
	return (LINE_NAME.exec(line)?.[0] ?? "") + text;
}
