import type { CharacterVoice } from "./settings";

export type CharacterBook = Record<string, CharacterVoice>;

export function nameKey(name: string): string {
	return name
		.toLowerCase()
		.replace(/^(?:the|a|an)\s+/u, "")
		.replace(/[^\p{L}\p{N}]+/gu, "");
}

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

	const merged = [...book[key].names];
	for (const name of unique)
		if (!merged.some((m) => nameKey(m) === nameKey(name))) merged.push(name);
	return {
		...book,
		[key]: { ...book[key], names: merged, voice: voice ?? book[key].voice },
	};
}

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

export type ProjectCharacter = {
	name: string;
	personality?: string;
	description?: string;
};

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
