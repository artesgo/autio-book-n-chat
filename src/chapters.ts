import { nameKey } from "./characters";

// A chapter is one composed story: a title and its lines, edited one at a time.
export type Chapter = { id: string; title: string; lines: string[] };

// The explicit `Name:` prefix a line can carry, matching src/story.ts.
const LINE_NAME = /^([\p{L}][\p{L}\p{N} .'’-]{0,38}):\s+/u;

// The character a line is explicitly pinned to, or null for narration.
export function lineSpeaker(line: string): string | null {
  const name = LINE_NAME.exec(line)?.[1].trim() ?? null;
  return name && nameKey(name) !== "narrator" ? name : null;
}

// Pin a line to a character, or back to narration, by rewriting its `Name:`
// prefix, which is what the story parser already understands.
export function withSpeaker(line: string, name: string | null): string {
  if (!name) return line.replace(LINE_NAME, "");
  return `${name}: ${line.replace(LINE_NAME, "").trimStart()}`;
}

export type ParsedProject = {
  chapters: { title: string; lines: string[] }[];
  active: number;
};

let nextId = 0;

// Ids only need to be unique within the session; loaded projects get fresh ones.
export function newChapter(title: string, lines: string[] = [""]): Chapter {
  nextId += 1;
  return { id: `chapter-${Date.now()}-${nextId}`, title, lines };
}

export function chapterLines(text: string): string[] {
  return text.replace(/\r?\n$/, "").split(/\r?\n/);
}

// Write every chapter and which one is open, so a load can restore both.
export function serializeProject(chapters: Chapter[], activeId: string): string {
  return JSON.stringify(
    {
      version: 1,
      active: Math.max(
        0,
        chapters.findIndex((c) => c.id === activeId),
      ),
      chapters: chapters.map(({ title, lines }) => ({ title, lines })),
    },
    null,
    2,
  );
}

// Anything that is not a chapter project returns null, so callers can fall back
// to treating a plain-text file as a single chapter.
export function parseProject(text: string): ParsedProject | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const { chapters, active } = data as { chapters?: unknown; active?: unknown };
  if (!Array.isArray(chapters)) return null;

  const parsed: ParsedProject["chapters"] = [];
  for (const item of chapters) {
    if (!item || typeof item !== "object") continue;
    const chapter = item as { title?: unknown; lines?: unknown };
    if (!Array.isArray(chapter.lines)) continue;
    parsed.push({
      title:
        typeof chapter.title === "string" && chapter.title.trim()
          ? chapter.title
          : "Untitled",
      lines: chapter.lines.map((line) => (typeof line === "string" ? line : "")),
    });
  }
  if (!parsed.length) return null;

  return {
    active:
      typeof active === "number" &&
      Number.isInteger(active) &&
      active >= 0 &&
      active < parsed.length
        ? active
        : 0,
    chapters: parsed,
  };
}
