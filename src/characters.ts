import type { CharacterVoice } from "./settings";

export type CharacterBook = Record<string, CharacterVoice>;

// Names compare without case, spaces or punctuation, so "Dr. Smith", "Dr Smith"
// and "dr-smith" all name the same character. A leading article is ignored too,
// so "the engineer" finds a character saved as "Engineer".
export function nameKey(name: string): string {
	return name
		.toLowerCase()
		.replace(/^(?:the|a|an)\s+/u, "")
		.replace(/[^\p{L}\p{N}]+/gu, "");
}

// Resolves any moniker to the character that owns it.
export function findCharacter(book: CharacterBook, name: string) {
	const wanted = nameKey(name);
	if (!wanted) return null;
	for (const [key, character] of Object.entries(book)) {
		if (
			nameKey(key) === wanted ||
			character.names.some((moniker) => nameKey(moniker) === wanted)
		)
			return { key, character };
	}
	return null;
}

// The label to show for a story mention: the moniker that was actually used,
// not the character's first stored name, so a mention of "Engineer" never
// surfaces as an unrelated first moniker such as "Richmond".
export function storyName(book: CharacterBook, name: string): string {
	const found = findCharacter(book, name);
	if (!found) return name;
	const wanted = nameKey(name);
	return (
		found.character.names.find((moniker) => nameKey(moniker) === wanted) ??
		found.character.names[0] ??
		name
	);
}

// Drops one moniker from whichever character owns it, deleting that character
// when it has no names left. Used to hand a line back to the narrator.
export function removeMoniker(book: CharacterBook, name: string): CharacterBook {
	const found = findCharacter(book, name);
	if (!found) return book;
	const wanted = nameKey(name);
	const remaining = found.character.names.filter(
		(moniker) => nameKey(moniker) !== wanted,
	);
	const next = { ...book };
	delete next[found.key];
	if (remaining.length) {
		const key =
			nameKey(found.key) === wanted ? remaining[0].toLowerCase() : found.key;
		next[key] = { ...found.character, names: remaining };
	}
	return next;
}

// Adds names to the character that already owns one of them, otherwise creates
// one keyed by the first name. A missing voice keeps the existing one, and a
// merge never drops the persona.
export function addCharacter(
	book: CharacterBook,
	names: string[],
	voice?: string,
): CharacterBook {
	const unique: string[] = [];
	const seen = new Set<string>();
	for (const raw of names) {
		const name = raw.trim();
		const key = nameKey(name);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		unique.push(name);
	}
	if (!unique.length) return book;

	const wanted = new Set(unique.map(nameKey));
	const key = Object.keys(book).find(
		(key) =>
			wanted.has(nameKey(key)) ||
			book[key].names.some((name) => wanted.has(nameKey(name))),
	);

	if (!key) {
		return {
			...book,
			[unique[0].toLowerCase()]: { names: unique, voice: voice ?? "" },
		};
	}

	// Adding a moniker to an existing character merges it in.
	const merged = [...book[key].names];
	for (const name of unique)
		if (!merged.some((m) => nameKey(m) === nameKey(name))) merged.push(name);
	return {
		...book,
		[key]: { ...book[key], names: merged, voice: voice ?? book[key].voice },
	};
}

// Set one persona field; a name with no character yet joins the book with no
// voice, because a detected character stays in the cast.
export function setPersona(
	book: CharacterBook,
	name: string,
	field: "personality" | "description",
	value: string,
): CharacterBook {
	const found = findCharacter(book, name);
	const key = found?.key ?? nameKey(name);
	if (!key) return book;
	const base = found?.character ?? { names: [name], voice: "" };
	return { ...book, [key]: { ...base, [field]: value } };
}

/** A character's persona as stored in the story project. */
export type ProjectCharacter = {
	name: string;
	personality?: string;
	description?: string;
};

// Personas travel with the story file; voice ids stay on this machine.
export function projectCharacters(book: CharacterBook): ProjectCharacter[] {
	const out: ProjectCharacter[] = [];
	for (const character of Object.values(book)) {
		const name = character.names[0];
		if (!name) continue;
		out.push({
			name,
			...(character.personality ? { personality: character.personality } : {}),
			...(character.description ? { description: character.description } : {}),
		});
	}
	return out;
}

// Merge a project's personas into the local book, keeping local voices.
export function applyPersonas(
	book: CharacterBook,
	characters: ProjectCharacter[],
): CharacterBook {
	let next = book;
	for (const { name, personality, description } of characters) {
		if (!personality && !description) continue;
		if (!findCharacter(next, name)) next = addCharacter(next, [name]);
		const found = findCharacter(next, name);
		if (!found) continue;
		next = {
			...next,
			[found.key]: {
				...found.character,
				...(personality ? { personality } : {}),
				...(description ? { description } : {}),
			},
		};
	}
	return next;
}
