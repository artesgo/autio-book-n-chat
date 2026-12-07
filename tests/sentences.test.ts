import { describe, expect, test } from "vitest";
import { takeSentences } from "../src/sentences";

const sentences = (text: string) => takeSentences(text)[0];

describe("Sentence splitting", () => {
  test("Titles and honorifics do not split a sentence", () => {
    expect(sentences("Mr. Smith met Mrs. Jones. They talked. Done. ")).toEqual([
      "Mr. Smith met Mrs. Jones.",
      "They talked.",
      "Done.",
    ]);
    expect(sentences("Dr. Who and Prof. X arrived. ")).toEqual(["Dr. Who and Prof. X arrived."]);
  });

  test("A title at the start of quoted speech does not split the sentence", () => {
    expect(sentences('"Mr. Smith left." She stayed. Done. ')).toEqual([
      '"Mr. Smith left."',
      "She stayed.",
      "Done.",
    ]);
    expect(sentences('He said, "Mrs. Jones agreed. Then left. ')).toEqual([
      'He said, "Mrs. Jones agreed.',
      "Then left.",
    ]);
  });

  test("Decimals do not split, and text without a terminator stays pending", () => {
    expect(sentences("Pi is 3.14 today. Right. Done. ")).toEqual([
      "Pi is 3.14 today.",
      "Right.",
      "Done.",
    ]);
    expect(takeSentences("A sentence")).toEqual([[], "A sentence"]);
  });

  test("Line breaks still separate sentences", () => {
    expect(sentences("Hello\nWorld\n")).toEqual(["Hello", "World"]);
  });
});
