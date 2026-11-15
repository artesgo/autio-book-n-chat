import { expect, test } from "vitest";
import { takeSentences } from "../src/sentences";

const sentences = (text: string) => takeSentences(text)[0];

test("titles do not split a sentence", () => {
  expect(sentences("Mr. Smith met Mrs. Jones. They talked. Done. ")).toEqual([
    "Mr. Smith met Mrs. Jones.",
    "They talked.",
    "Done.",
  ]);
  expect(sentences("Dr. Who and Prof. X arrived. ")).toEqual(["Dr. Who and Prof. X arrived."]);
});

test("decimals and missing whitespace do not split", () => {
  expect(sentences("Pi is 3.14 today. Right. Done. ")).toEqual([
    "Pi is 3.14 today.",
    "Right.",
    "Done.",
  ]);
  expect(takeSentences("A sentence")).toEqual([[], "A sentence"]);
});

test("newlines still split", () => {
  expect(sentences("Hello\nWorld\n")).toEqual(["Hello", "World"]);
});
