import type { CharacterVoice } from "./settings";

export type CharacterBook = Record<string, CharacterVoice>;

// Resolves any moniker to the character that owns it.
export function findCharacter(book: CharacterBook, name: string) {
  const wanted = name.toLowerCase();
  for (const [key, character] of Object.entries(book)) {
    if (
      key === wanted ||
      character.names.some((moniker) => moniker.toLowerCase() === wanted)
    )
      return { key, character };
  }
  return null;
}

// Adds names to the character that already owns one of them, otherwise creates
// one keyed by the first name. A missing voice keeps the existing one.
export function addCharacter(
  book: CharacterBook,
  names: string[],
  voice?: string,
): CharacterBook {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    unique.push(name);
  }
  if (!unique.length) return book;

  const wanted = unique.map((name) => name.toLowerCase());
  const key = Object.keys(book).find(
    (key) =>
      wanted.includes(key) ||
      book[key].names.some((name) => wanted.includes(name.toLowerCase())),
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
    if (!merged.some((m) => m.toLowerCase() === name.toLowerCase()))
      merged.push(name);
  return {
    ...book,
    [key]: { names: merged, voice: voice ?? book[key].voice },
  };
}
