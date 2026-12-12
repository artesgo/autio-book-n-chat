export const NARRATOR_OPTION = "__narrator";

const READER_HUES = [212, 265, 320, 178, 28, 292, 198, 340];
export function readerHue(name: string) {
	const hash = Array.from(name).reduce(
		(h, ch) => (h * 31 + (ch.codePointAt(0) ?? 0)) % 360,
		0,
	);
	return READER_HUES[hash % READER_HUES.length];
}
