import { expect, test } from "vitest";
import { parseStory } from "../src/story";

test("splits character lines from narration", () => {
  const story = parseStory(
    'ALICE: "Hello there."\nBob: "Hello, Alice."\nThe wind blew through the trees.',
  );
  expect(story.characters).toEqual(["ALICE", "Bob"]);
  expect(story.lines).toEqual([
    { speaker: "ALICE", text: '"Hello there."' },
    { speaker: "Bob", text: '"Hello, Alice."' },
    { speaker: null, text: "The wind blew through the trees." },
  ]);
});

test("narrator label is narration and keeps its text", () => {
  const story = parseStory("narrator: It was a dark night.\nALICE: Ready?");
  expect(story.characters).toEqual(["ALICE"]);
  expect(story.lines[0]).toEqual({ speaker: null, text: "It was a dark night." });
});

test("characters are deduplicated case-insensitively", () => {
  const story = parseStory("Alice: One.\nALICE: Two.\nAlice: Three.");
  expect(story.characters).toEqual(["Alice"]);
  expect(story.lines.map((l) => l.speaker)).toEqual(["Alice", "ALICE", "Alice"]);
});

test("names keep spaces, dots, apostrophes and hyphens", () => {
  const story = parseStory("Mary-Jane O'Neil: Hi.\nMr. Smith: Hello.");
  expect(story.characters).toEqual(["Mary-Jane O'Neil", "Mr. Smith"]);
});

test("times, paths and URLs stay narration", () => {
  expect(parseStory("10:30 the train left.").characters).toEqual([]);
  expect(parseStory("C:\\Users\\me went home.").characters).toEqual([]);
  expect(parseStory("https://example.com is down.").characters).toEqual([]);
});

test("colons inside the line do not split the speaker", () => {
  expect(parseStory("Alice: He said: hello.").lines[0]).toEqual({
    speaker: "Alice",
    text: "He said: hello.",
  });
});

test("blank lines and empty text are ignored", () => {
  expect(parseStory("")).toEqual({ lines: [], characters: [] });
  expect(parseStory("\n\n  \n").lines).toEqual([]);
});

test("a name after the quote is the speaker", () => {
  expect(parseStory('"that\'s right" said Mark')).toEqual({
    lines: [
      { speaker: "Mark", text: '"that\'s right"' },
      { speaker: null, text: "said Mark" },
    ],
    characters: ["Mark"],
  });
});

test("a name in the dialogue tag wins over a name inside the quote", () => {
  const story = parseStory('"i\'m alright David", mumbled Mary');
  expect(story.lines[0]).toEqual({
    speaker: "Mary",
    text: '"i\'m alright David"',
  });
  expect(story.lines[1]).toEqual({ speaker: null, text: ", mumbled Mary" });
  expect(story.characters).toEqual(["Mary"]);
});

test("a tag before the quote also names the speaker", () => {
  const speakerOfQuote = (text: string) =>
    parseStory(text).lines.find((line) => line.text.startsWith('"'))?.speaker;
  expect(speakerOfQuote('Mark said, "Hello."')).toBe("Mark");
  expect(speakerOfQuote('Mark said to David, "Hello."')).toBe("Mark");
  expect(speakerOfQuote('"Hello," said Mark to David')).toBe("Mark");
});

test("curly quotes are attributed the same way", () => {
  const story = parseStory("“That’s right,” said Mark.");
  expect(story.lines.find((line) => line.text.startsWith("“"))?.speaker).toBe(
    "Mark",
  );
});

test("narration around a quote keeps the narrator voice", () => {
  expect(parseStory('Alice walked in. "Hello."').lines).toEqual([
    { speaker: null, text: "Alice walked in." },
    { speaker: "Alice", text: '"Hello."' },
  ]);
});

test("a pronoun tag refers to the latest mention", () => {
  const story = parseStory(
    'Alice entered.\n"I\'m fine," she said, turning to Mark.',
  );
  expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
    "Alice",
  );
  expect(story.characters).toEqual(["Alice"]);
});

test("a name before the quote wins over a pronoun tag", () => {
  const story = parseStory('Alice smiled. "I\'m fine," she said.');
  expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
    "Alice",
  );
});

test("a later pronoun does not hide the name in the tag", () => {
  const story = parseStory('"Hi," said Mark, and she laughed.');
  expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
    "Mark",
  );
});

test("a name that is also a common word works in a tag", () => {
  const story = parseStory('Will said, "Hello."');
  expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
    "Will",
  );
});

test("a bare quote uses the latest character mentioned", () => {
  const story = parseStory('Alice walked into the room.\n"Hello?"');
  expect(story.lines.map((l) => l.speaker)).toEqual([null, "Alice"]);
  expect(story.characters).toEqual(["Alice"]);
});

test("the latest narration name wins", () => {
  const story = parseStory('Mark waved at Alice.\n"Hello?"');
  expect(story.lines[1].speaker).toBe("Alice");
});

test("a dialogue tag overrides the latest mention", () => {
  const story = parseStory('Alice sat down.\n"That\'s right," said Mark.');
  expect(story.lines[1].speaker).toBe("Mark");
  expect(story.characters).toEqual(["Mark"]);
});

test("unattributed quotes continue the last speaker", () => {
  const story = parseStory('"Hi," said Mark.\n"Are you there?"');
  expect(story.lines.map((l) => l.speaker)).toEqual(["Mark", null, "Mark"]);
});

test("unattributed quotes alternate between the last two mentions", () => {
  const story = parseStory(
    'Tomas and Smith argued.\n"Hello?"\n"Continent."\n"And you?"',
  );
  expect(
    story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
  ).toEqual(["Smith", "Tomas", "Smith"]);
});

test("multiple unattributed quotes on one line alternate", () => {
  const story = parseStory('Tomas and Smith argued. "Hello?" "Continent."');
  expect(
    story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
  ).toEqual(["Smith", "Tomas"]);
});

test("a tagged quote hands the next unattributed reply to the other mention", () => {
  const story = parseStory(
    'Tomas met Smith.\n"Hello," said Tomas.\n"Hi."',
  );
  expect(
    story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
  ).toEqual(["Tomas", "Smith"]);
});

test("a pronoun tag does not consume the other mention", () => {
  const story = parseStory(
    'Tomas and Smith talked.\n"Hello," she said.\n"Hi."',
  );
  expect(
    story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
  ).toEqual(["Smith", "Tomas"]);
});

test("a bare quote without anyone mentioned stays narration", () => {
  expect(parseStory('"Hello?"')).toEqual({
    lines: [{ speaker: null, text: '"Hello?"' }],
    characters: [],
  });
});

test("narration names enter the cast only when they speak", () => {
  expect(parseStory("Alice walked in.").characters).toEqual([]);
});

test("known monikers match narration case-insensitively", () => {
  const story = parseStory(
    "The next day, the 28th of March, when the engineer awoke, about eight o’clock, he saw his companions beside him watching, and, as on the day before, his first words were,\n\n“Island or continent?”",
    ["the engineer"],
  );
  expect(story.lines.at(-1)?.speaker).toBe("the engineer");
  expect(story.characters).toEqual(["the engineer"]);
});

test("a known moniker can attribute a dialogue tag", () => {
  const story = parseStory(
    "“Island or continent?” asked the engineer.",
    ["the engineer"],
  );
  expect(
    story.lines.find((line) => line.text.startsWith("“"))?.speaker,
  ).toBe("the engineer");
});

test("moniker case does not matter and the stored spelling is used", () => {
  const story = parseStory(
    'The ENGINEER spoke.\n"Island or continent?"',
    ["The Engineer"],
  );
  expect(story.characters).toEqual(["The Engineer"]);
});

test("monikers do not match inside longer words", () => {
  const story = parseStory('He studied engineering.\n"Hello?"', ["engineer"]);
  expect(story.lines[1].speaker).toBeNull();
});
