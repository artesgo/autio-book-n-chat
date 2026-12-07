import { describe, expect, test } from "vitest";
import {
	extractDescriptions,
	extractGroups,
	formatSpec,
} from "../scripts/test-spec.mjs";

describe("Test spec extraction", () => {
	test("Test and it descriptions are extracted from source text", () => {
		const source = [
			'test("first case", () => {});',
			"it('second case', () => {});",
			'test(`third case`, () => {});',
		].join("\n");
		expect(extractDescriptions(source)).toEqual([
			"first case",
			"second case",
			"third case",
		]);
	});

	test("Escaped quotes are kept and commented-out tests are ignored", () => {
		const source = [
			'// test("commented out", () => {});',
			' * test("also commented", () => {});',
			' test("says \\"hello\\"", () => {});',
		].join("\n");
		expect(extractDescriptions(source)).toEqual(['says "hello"']);
	});

	test("Descriptions are grouped under their describe block", () => {
		const source = [
			'describe("First group", () => {',
			'  test("one", () => {});',
			'  test("two", () => {});',
			"});",
			'describe("Second group", () => {',
			'  test("three", () => {});',
			"});",
		].join("\n");
		expect(extractGroups(source)).toEqual([
			{ name: "First group", descriptions: ["one", "two"] },
			{ name: "Second group", descriptions: ["three"] },
		]);
	});
});

describe("Test spec formatting", () => {
	test("Groups are formatted as Markdown sections", () => {
		expect(
			formatSpec([
				{ name: "First group", descriptions: ["one", "two"] },
				{ name: "Second group", descriptions: ["three"] },
			]),
		).toBe("## First group\n\n- one\n- two\n\n## Second group\n\n- three");
	});
});
