import { describe, expect, test } from "vitest";
import {
  chapterLines,
  newChapter,
  parseProject,
  serializeProject,
} from "../src/chapters";

describe("Chapter projects", () => {
  test("A saved project round-trips lines, plot beats, strings and open chapter", () => {
    const first = newChapter(
      "Arrival",
      [
        { text: "The lantern swayed." },
        { text: 'Mara: "Stay."' },
        { text: "Tomas: Go.", struck: true },
      ],
      [
        { id: "p1", text: "The lantern dies.", y: 20 },
        { id: "p2", text: "Mara runs.", y: 140, done: true },
      ],
    );
    const second = newChapter(
      "Nightfall",
      [{ text: "Tomas: Go." }, { text: "Silence." }],
      [{ id: "p3", text: "Tomas waits.", y: 16 }],
    );
    const text = serializeProject(
      [first, second],
      second.id,
      [
        { id: "e1", from: "p1", to: "p3" },
        { id: "e2", from: "p2", to: "p3" },
      ],
      [
        { name: "Mara", personality: "Wry", description: "A thief." },
        { name: "Tomas", personality: "Loyal" },
      ],
    );
    expect(parseProject(text)).toEqual({
      chapters: [
        {
          title: "Arrival",
          lines: [
            { text: "The lantern swayed." },
            { text: 'Mara: "Stay."' },
            { text: "Tomas: Go.", struck: true },
          ],
          plot: [
            { id: "p1", text: "The lantern dies.", y: 20 },
            { id: "p2", text: "Mara runs.", y: 140, done: true },
          ],
        },
        {
          title: "Nightfall",
          lines: [{ text: "Tomas: Go." }, { text: "Silence." }],
          plot: [{ id: "p3", text: "Tomas waits.", y: 16 }],
        },
      ],
      edges: [
        { id: "e1", from: "p1", to: "p3" },
        { id: "e2", from: "p2", to: "p3" },
      ],
      characters: [
        { name: "Mara", personality: "Wry", description: "A thief." },
        { name: "Tomas", personality: "Loyal" },
      ],
      active: 1,
    });
  });

  test("A project with no open chapter falls back to the first", () => {
    const text = serializeProject([newChapter("One"), newChapter("Two")], "gone");
    expect(parseProject(text)?.active).toBe(0);
  });

  test("Plain text and malformed projects are rejected, not guessed", () => {
    expect(parseProject("just a story")).toBeNull();
    expect(parseProject("")).toBeNull();
    expect(parseProject("{}")).toBeNull();
    expect(parseProject('{"chapters":[]}')).toBeNull();
    expect(parseProject('{"chapters":[{"lines":"no"}]}')).toBeNull();
  });

  test("Bad chapter fields are repaired instead of dropping the project", () => {
    const parsed = parseProject(
      '{"active":5,"chapters":[{"title":"  ","lines":["a",2,null]},42]}',
    );
    expect(parsed).toEqual({
      chapters: [
        {
          title: "Untitled",
          lines: [{ text: "a" }, { text: "" }, { text: "" }],
          plot: [],
        },
      ],
      edges: [],
      characters: [],
      active: 0,
    });
  });
});

describe("Chapter line splitting", () => {
  test("A text file becomes one editor per line and drops a trailing newline", () => {
    expect(chapterLines("One\nTwo\n")).toEqual([
      { text: "One" },
      { text: "Two" },
    ]);
    expect(chapterLines("One\r\nTwo")).toEqual([{ text: "One" }, { text: "Two" }]);
    expect(chapterLines("")).toEqual([{ text: "" }]);
  });

  test("Projects saved before struck lines existed still load", () => {
    const parsed = parseProject(
      '{"chapters":[{"title":"Old","lines":["One","Two"]}]}',
    );
    expect(parsed?.chapters[0].lines).toEqual([
      { text: "One" },
      { text: "Two" },
    ]);
  });
});

describe("Project personas", () => {
  test("Nameless personas are dropped and bad fields are ignored", () => {
    const parsed = parseProject(
      JSON.stringify({
        chapters: [{ title: "One", lines: ["a"] }],
        characters: [
          { name: " Mara ", personality: " Wry ", description: 42 },
          { name: "", personality: "nobody" },
          { personality: "no name" },
        ],
      }),
    );
    expect(parsed?.characters).toEqual([
      { name: " Mara ", personality: " Wry " },
    ]);
  });
});

describe("Plot map data", () => {
  test("Strings whose beats are gone, self-links and bad beats are dropped", () => {
    const parsed = parseProject(
      JSON.stringify({
        chapters: [
          {
            title: "One",
            lines: ["a"],
            plot: [
              { id: "p1", text: "Beat", y: 10 },
              { id: "", text: "no id" },
              { text: "no id either" },
            ],
          },
        ],
        edges: [
          { id: "e1", from: "p1", to: "gone" },
          { id: "e2", from: "p1", to: "p1" },
          { id: "e3", from: "p1", to: "p1" },
        ],
      }),
    );
    expect(parsed?.chapters[0].plot).toEqual([{ id: "p1", text: "Beat", y: 10 }]);
    expect(parsed?.edges).toEqual([]);
  });

  test("A beat keeps its position and done flag across a round-trip", () => {
    const chapter = newChapter("One", [{ text: "a" }], [
      { id: "p1", text: "Beat", y: 88, done: true },
    ]);
    const parsed = parseProject(serializeProject([chapter], chapter.id));
    expect(parsed?.chapters[0].plot).toEqual([
      { id: "p1", text: "Beat", y: 88, done: true },
    ]);
  });
});

