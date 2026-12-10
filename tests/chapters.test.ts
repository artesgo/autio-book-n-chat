import { describe, expect, test } from "vitest";
import {
  chapterLines,
  lineSpeaker,
  newChapter,
  parseProject,
  serializeProject,
  withSpeaker,
} from "../src/chapters";

describe("Chapter projects", () => {
  test("A saved project round-trips its chapters, lines and open chapter", () => {
    const first = newChapter("Arrival", ["The lantern swayed.", 'Mara: "Stay."']);
    const second = newChapter("Nightfall", ["Tomas: Go."]);
    const text = serializeProject([first, second], second.id);
    expect(parseProject(text)).toEqual({
      chapters: [
        { title: "Arrival", lines: ["The lantern swayed.", 'Mara: "Stay."'] },
        { title: "Nightfall", lines: ["Tomas: Go."] },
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
      chapters: [{ title: "Untitled", lines: ["a", "", ""] }],
      active: 0,
    });
  });
});

describe("Chapter line splitting", () => {
  test("A text file becomes one editor per line and drops a trailing newline", () => {
    expect(chapterLines("One\nTwo\n")).toEqual(["One", "Two"]);
    expect(chapterLines("One\r\nTwo")).toEqual(["One", "Two"]);
    expect(chapterLines("")).toEqual([""]);
  });
});

describe("Inline line speakers", () => {
  test("The `Name:` prefix names the speaker, and Narrator is none", () => {
    expect(lineSpeaker("Mara: We should go.")).toBe("Mara");
    expect(lineSpeaker("Dr. Smith: Hello.")).toBe("Dr. Smith");
    expect(lineSpeaker("Narrator: The rain fell.")).toBeNull();
    expect(lineSpeaker("The rain fell.")).toBeNull();
    expect(lineSpeaker("")).toBeNull();
  });

  test("Pinning a line rewrites or removes the prefix and keeps the text", () => {
    expect(withSpeaker("The rain fell.", "Mara")).toBe("Mara: The rain fell.");
    expect(withSpeaker("Mara: The rain fell.", "Tomas")).toBe(
      "Tomas: The rain fell.",
    );
    expect(withSpeaker('Mara: "Hi," she said.', null)).toBe('"Hi," she said.');
    expect(withSpeaker("The rain fell.", null)).toBe("The rain fell.");
  });
});

