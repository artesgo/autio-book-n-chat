import { describe, expect, test } from "vitest";
import { castCharacters, parseStory } from "../src/story";

describe("Story character lines", () => {
  test("Character-labelled lines are split from narration", () => {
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

  test("A narrator label stays narration and keeps its text", () => {
    const story = parseStory("narrator: It was a dark night.\nALICE: Ready?");
    expect(story.characters).toEqual(["ALICE"]);
    expect(story.lines[0]).toEqual({ speaker: null, text: "It was a dark night." });
  });

  test("Characters are deduplicated even when their names use different case", () => {
    const story = parseStory("Alice: One.\nALICE: Two.\nAlice: Three.");
    expect(story.characters).toEqual(["Alice"]);
    expect(story.lines.map((l) => l.speaker)).toEqual(["Alice", "ALICE", "Alice"]);
  });

  test("Character names keep spaces, dots, apostrophes and hyphens", () => {
    const story = parseStory("Mary-Jane O'Neil: Hi.\nMr. Smith: Hello.");
    expect(story.characters).toEqual(["Mary-Jane O'Neil", "Mr. Smith"]);
  });

  test("Times, file paths and URLs are not mistaken for speakers", () => {
    expect(parseStory("10:30 the train left.").characters).toEqual([]);
    expect(parseStory("C:\\Users\\me went home.").characters).toEqual([]);
    expect(parseStory("https://example.com is down.").characters).toEqual([]);
  });

  test("Colons inside dialogue do not split off another speaker", () => {
    expect(parseStory("Alice: He said: hello.").lines[0]).toEqual({
      speaker: "Alice",
      text: "He said: hello.",
    });
  });

  test("Blank lines and empty input produce no story lines", () => {
    expect(parseStory("")).toEqual({
      lines: [],
      characters: [],
      sources: {},
      lineSources: [],
    });
    expect(parseStory("\n\n  \n").lines).toEqual([]);
  });

  test("Each parsed line records the editor line it came from", () => {
    expect(parseStory("Alice: One.\n\nBob: Two.").lineSources).toEqual([0, 2]);
    expect(parseStory('"Hi," said Bob.').lineSources).toEqual([0, 0]);
  });
});

describe("Story dialogue tags", () => {
  test("A name after a quote is treated as the speaker", () => {
    expect(parseStory('"that\'s right" said Mark')).toEqual({
      lines: [
        { speaker: "Mark", text: '"that\'s right"' },
        { speaker: null, text: "said Mark" },
      ],
      characters: ["Mark"],
      sources: { mark: '"that\'s right" said Mark' },
      lineSources: [0, 0],
    });
  });

  test("The dialogue tag wins over a name spoken inside the quote", () => {
    const story = parseStory('"i\'m alright David", mumbled Mary');
    expect(story.lines[0]).toEqual({
      speaker: "Mary",
      text: '"i\'m alright David"',
    });
    expect(story.lines[1]).toEqual({ speaker: null, text: ", mumbled Mary" });
    expect(story.characters).toEqual(["Mary"]);
  });

  test("A dialogue tag before the quote also identifies the speaker", () => {
    const speakerOfQuote = (text: string) =>
      parseStory(text).lines.find((line) => line.text.startsWith('"'))?.speaker;
    expect(speakerOfQuote('Mark said, "Hello."')).toBe("Mark");
    expect(speakerOfQuote('Mark said to David, "Hello."')).toBe("Mark");
    expect(speakerOfQuote('"Hello," said Mark to David')).toBe("Mark");
  });

  test("Curly quotes are attributed the same way as straight quotes", () => {
    const story = parseStory("“That’s right,” said Mark.");
    expect(story.lines.find((line) => line.text.startsWith("“"))?.speaker).toBe(
      "Mark",
    );
  });

  test("Narration beside a quote keeps the narrator voice", () => {
    expect(parseStory('Alice walked in. "Hello."').lines).toEqual([
      { speaker: null, text: "Alice walked in." },
      { speaker: "Alice", text: '"Hello."' },
    ]);
  });

  test("A pronoun tag refers to the most recently mentioned character", () => {
    const story = parseStory(
      'Alice entered.\n"I\'m fine," she said, turning to Mark.',
    );
    expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
      "Alice",
    );
    expect(story.characters).toEqual(["Alice"]);
  });

  test("A name before the quote beats a later pronoun tag", () => {
    const story = parseStory('Alice smiled. "I\'m fine," she said.');
    expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
      "Alice",
    );
  });

  test("A pronoun later in the sentence does not hide the tagged name", () => {
    const story = parseStory('"Hi," said Mark, and she laughed.');
    expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
      "Mark",
    );
  });

  test("A name that is also a common word still works in a dialogue tag", () => {
    const story = parseStory('Will said, "Hello."');
    expect(story.lines.find((line) => line.text.startsWith('"'))?.speaker).toBe(
      "Will",
    );
  });
});

describe("Unattributed quotes", () => {
  test("An unattributed quote goes to the latest character mentioned", () => {
    const story = parseStory('Alice walked into the room.\n"Hello?"');
    expect(story.lines.map((l) => l.speaker)).toEqual([null, "Alice"]);
    expect(story.characters).toEqual(["Alice"]);
  });

  test("The last name mentioned in narration owns the next bare quote", () => {
    const story = parseStory('Mark waved at Alice.\n"Hello?"');
    expect(story.lines[1].speaker).toBe("Alice");
  });

  test("An explicit dialogue tag overrides the latest narration mention", () => {
    const story = parseStory('Alice sat down.\n"That\'s right," said Mark.');
    expect(story.lines[1].speaker).toBe("Mark");
    expect(story.characters).toEqual(["Mark"]);
  });

  test("Consecutive unattributed quotes keep the last speaker", () => {
    const story = parseStory('"Hi," said Mark.\n"Are you there?"');
    expect(story.lines.map((l) => l.speaker)).toEqual(["Mark", null, "Mark"]);
  });

  test("Unattributed quotes alternate between the last two characters mentioned", () => {
    const story = parseStory(
      'Tomas and Smith argued.\n"Hello?"\n"Continent."\n"And you?"',
    );
    expect(
      story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
    ).toEqual(["Smith", "Tomas", "Smith"]);
  });

  test("Two unattributed quotes on one line alternate between the mentioned characters", () => {
    const story = parseStory('Tomas and Smith argued. "Hello?" "Continent."');
    expect(
      story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
    ).toEqual(["Smith", "Tomas"]);
  });

  test("A tagged quote gives the next unattributed reply to the other character", () => {
    const story = parseStory(
      'Tomas met Smith.\n"Hello," said Tomas.\n"Hi."',
    );
    expect(
      story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
    ).toEqual(["Tomas", "Smith"]);
  });

  test("Alternation skips narration-only names such as places", () => {
    const story = parseStory(
      'Pencroff travelled to Richmond.\n"Hello," said the engineer.\n"Hi."',
      ["Engineer"],
    );
    expect(
      story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
    ).toEqual(["Engineer", "Engineer"]);
    expect(story.characters).toEqual(["Engineer"]);
  });

  test("Alternation still works when both characters are saved monikers", () => {
    const story = parseStory(
      'Tomas met Smith.\n"Hello," said Tomas.\n"Hi."',
      ["Tomas", "Smith"],
    );
    expect(
      story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
    ).toEqual(["Tomas", "Smith"]);
  });

  test("A pronoun tag does not consume the other character in the alternation", () => {
    const story = parseStory(
      'Tomas and Smith talked.\n"Hello," she said.\n"Hi."',
    );
    expect(
      story.lines.filter((l) => l.text.startsWith('"')).map((l) => l.speaker),
    ).toEqual(["Smith", "Tomas"]);
  });

  test("A bare quote with no one mentioned stays narration", () => {
    expect(parseStory('"Hello?"')).toEqual({
      lines: [{ speaker: null, text: '"Hello?"' }],
      characters: [],
      sources: {},
      lineSources: [0],
    });
  });
});

describe("Story cast membership", () => {
  test("The detected source line keeps the quote and its dialogue tag", () => {
    const story = parseStory(
      "“A grain of corn?” said the engineer, quickly.",
      ["Engineer"],
    );
    expect(story.sources.engineer).toBe(
      "“A grain of corn?” said the engineer, quickly.",
    );
  });

  test("Narration names enter the cast only after they speak", () => {
    expect(parseStory("Alice walked in.").characters).toEqual([]);
  });
});

describe("Saved monikers", () => {
  test("Known monikers are found in narration regardless of case", () => {
    const story = parseStory(
      "The next day, the 28th of March, when the engineer awoke, about eight o’clock, he saw his companions beside him watching, and, as on the day before, his first words were,\n\n“Island or continent?”",
      ["the engineer"],
    );
    expect(story.lines.at(-1)?.speaker).toBe("the engineer");
    expect(story.characters).toEqual(["the engineer"]);
  });

  test("A known moniker can identify the speaker in a dialogue tag", () => {
    const story = parseStory(
      "“Island or continent?” asked the engineer.",
      ["the engineer"],
    );
    expect(
      story.lines.find((line) => line.text.startsWith("“"))?.speaker,
    ).toBe("the engineer");
  });

  test("A moniker's stored spelling is used even when the story changes its case", () => {
    const story = parseStory(
      'The ENGINEER spoke.\n"Island or continent?"',
      ["The Engineer"],
    );
    expect(story.characters).toEqual(["The Engineer"]);
  });

  test("A moniker does not match inside a longer word", () => {
    const story = parseStory('He studied engineering.\n"Hello?"', ["engineer"]);
    expect(story.lines[1].speaker).toBeNull();
  });

  test("Punctuation around a moniker does not block a match", () => {
    const story = parseStory(
      '"That will do just fine," said the engineer, as he continues.',
      ["Engineer"],
    );
    expect(story.lines[0].speaker).toBe("Engineer");
  });

  test("Punctuation inside a moniker is optional when matching", () => {
    const story = parseStory(
      '"Island or continent?" asked Dr Smith.',
      ["Dr. Smith"],
    );
    expect(story.lines[0].speaker).toBe("Dr. Smith");
    expect(story.characters).toEqual(["Dr. Smith"]);
  });
});

describe("Story role tags", () => {
  test("A lowercase role in a dialogue tag still names the speaker", () => {
    const story = parseStory(
      "Pencroff had given him some ringdoves in Richmond, and one grain stayed in his pocket.\n\n“A grain of corn?” said the engineer, quickly.",
    );
    expect(
      story.lines.find((line) => line.text.startsWith("“"))?.speaker,
    ).toBe("the engineer");
    expect(story.characters).toEqual(["the engineer"]);
  });

  test("A role tag maps to a character saved without its article", () => {
    const story = parseStory('"A grain of corn?" said the engineer, quickly.', [
      "Engineer",
    ]);
    expect(story.lines[0].speaker).toBe("Engineer");
  });

  test("An inline role beats an earlier mention even with a pronoun tag", () => {
    const story = parseStory(
      'Richmond was quiet.\n\n"A grain of corn?" as he continued, said the engineer.',
    );
    expect(
      story.lines.find((line) => line.text.startsWith('"'))?.speaker,
    ).toBe("the engineer");
  });

  test("A name after a pronoun tag is the addressee, not the speaker", () => {
    const story = parseStory('Alice entered.\n"Hello," she said to Mark.');
    expect(
      story.lines.find((line) => line.text.startsWith('"'))?.speaker,
    ).toBe("Alice");
  });
});

describe("Story cast rows", () => {
  test("Aliases of one saved character collapse to a single row", () => {
    const story = parseStory("Smith: One.\nEngineer: Two.\nMara: Three.");
    const book = {
      tomas: { names: ["Tomas", "Smith", "Engineer"], voice: "lola" },
    };
    expect(castCharacters(story, book)).toEqual(["Smith", "Mara"]);
  });

  test("Names with no saved character stay as written, one per name", () => {
    const story = parseStory("Alice: One.\nALICE: Two.");
    expect(castCharacters(story, {})).toEqual(["Alice"]);
  });
});
