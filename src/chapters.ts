import type { ProjectCharacter } from "./characters";

export type ChapterLine = { text: string; struck?: boolean };

export type PlotNode = { id: string; text: string; y: number; done?: boolean };
export type PlotEdge = { id: string; from: string; to: string };

export type Chapter = {
  id: string;
  title: string;
  lines: ChapterLine[];
  plot: PlotNode[];
};

export type ParsedProject = {
  chapters: { title: string; lines: ChapterLine[]; plot: PlotNode[] }[];
  edges: PlotEdge[];
  characters: ProjectCharacter[];
  active: number;
};

let nextId = 0;

function nextKey(prefix: string): string {
  nextId += 1;
  return `${prefix}-${Date.now()}-${nextId}`;
}

export function newChapter(
  title: string,
  lines: ChapterLine[] = [{ text: "" }],
  plot: PlotNode[] = [],
): Chapter {
  return { id: nextKey("chapter"), title, lines, plot };
}

export function newPlot(text = "", y = 16): PlotNode {
  return { id: nextKey("plot"), text, y };
}

export function chapterLines(text: string): ChapterLine[] {
  return text
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((line) => ({ text: line }));
}

export function serializeProject(
  chapters: Chapter[],
  activeId: string,
  edges: PlotEdge[] = [],
  characters: ProjectCharacter[] = [],
): string {
  return JSON.stringify(
    {
      version: 1,
      active: Math.max(
        0,
        chapters.findIndex((c) => c.id === activeId),
      ),
      chapters: chapters.map(({ title, lines, plot }) => ({
        title,
        lines,
        plot,
      })),
      edges,
      characters,
    },
    null,
    2,
  );
}

function parsePlot(item: unknown): PlotNode | null {
  if (!item || typeof item !== "object") return null;
  const { id, text, y, done } = item as {
    id?: unknown;
    text?: unknown;
    y?: unknown;
    done?: unknown;
  };
  if (typeof id !== "string" || !id) return null;
  return {
    id,
    text: typeof text === "string" ? text : "",
    y: typeof y === "number" && Number.isFinite(y) ? Math.max(0, y) : 16,
    ...(done === true ? { done: true } : {}),
  };
}

export function parseProject(text: string): ParsedProject | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const { chapters, active, edges, characters } = data as {
    chapters?: unknown;
    active?: unknown;
    edges?: unknown;
    characters?: unknown;
  };
  if (!Array.isArray(chapters)) return null;

  const parsed: ParsedProject["chapters"] = [];
  for (const item of chapters) {
    if (!item || typeof item !== "object") continue;
    const chapter = item as { title?: unknown; lines?: unknown; plot?: unknown };
    if (!Array.isArray(chapter.lines)) continue;
    parsed.push({
      title:
        typeof chapter.title === "string" && chapter.title.trim()
          ? chapter.title
          : "Untitled",
      lines: chapter.lines.map((line) => {
        if (typeof line === "string") return { text: line };
        if (!line || typeof line !== "object") return { text: "" };
        const { text, struck } = line as { text?: unknown; struck?: unknown };
        return {
          text: typeof text === "string" ? text : "",
          ...(struck === true ? { struck: true } : {}),
        };
      }),
      plot: Array.isArray(chapter.plot)
        ? chapter.plot.map(parsePlot).filter((node): node is PlotNode => !!node)
        : [],
    });
  }
  if (!parsed.length) return null;

  const known = new Set(parsed.flatMap((c) => c.plot.map((n) => n.id)));
  const links: PlotEdge[] = [];
  if (Array.isArray(edges)) {
    for (const item of edges) {
      if (!item || typeof item !== "object") continue;
      const { id, from, to } = item as {
        id?: unknown;
        from?: unknown;
        to?: unknown;
      };
      if (
        typeof id === "string" &&
        typeof from === "string" &&
        typeof to === "string" &&
        known.has(from) &&
        known.has(to) &&
        from !== to
      ) {
        links.push({ id, from, to });
      }
    }
  }

  return {
    active:
      typeof active === "number" &&
      Number.isInteger(active) &&
      active >= 0 &&
      active < parsed.length
        ? active
        : 0,
    chapters: parsed,
    edges: links,
    characters: Array.isArray(characters)
      ? characters
          .filter(
            (item): item is { name: string } =>
              !!item &&
              typeof item === "object" &&
              typeof (item as { name?: unknown }).name === "string" &&
              !!(item as { name: string }).name.trim(),
          )
          .map((item) => {
            const { name, personality, description } = item as {
              name: string;
              personality?: unknown;
              description?: unknown;
            };
            return {
              name,
              ...(typeof personality === "string" && personality
                ? { personality }
                : {}),
              ...(typeof description === "string" && description
                ? { description }
                : {}),
            };
          })
      : [],
  };
}
