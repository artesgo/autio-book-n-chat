import { expect, test } from "vitest";
import { addCharacter, findCharacter } from "../src/characters";

const book = {
	tomas: { names: ["Tomas", "Smith", "Engineer"], voice: "lola" },
	mara: { names: ["Mara"], voice: "ryan" },
};

test("any moniker resolves to its character, case-insensitively", () => {
	expect(findCharacter(book, "smith")?.key).toBe("tomas");
	expect(findCharacter(book, "ENGINEER")?.character.voice).toBe("lola");
	expect(findCharacter(book, "Mara")?.key).toBe("mara");
	expect(findCharacter(book, "Nobody")).toBeNull();
});

test("a new character keeps the whole name list", () => {
	const next = addCharacter({}, ["Tomas", "Smith", "Engineer"], "lola");
	expect(next).toEqual({
		tomas: { names: ["Tomas", "Smith", "Engineer"], voice: "lola" },
	});
});

test("names are deduplicated case-insensitively", () => {
	expect(addCharacter({}, ["Tomas", "tomas", "Smith"])).toEqual({
		tomas: { names: ["Tomas", "Smith"], voice: "" },
	});
});

test("adding a moniker merges it into the owning character", () => {
	const next = addCharacter(book, ["Tomas", "T. Smith"], "alba");
	expect(next.tomas.names).toEqual(["Tomas", "Smith", "Engineer", "T. Smith"]);
	expect(next.tomas.voice).toBe("alba");
});

test("a name that matches nothing makes a new character", () => {
	expect(addCharacter(book, ["T. Smith"], "alba")).toEqual({
		...book,
		"t. smith": { names: ["T. Smith"], voice: "alba" },
	});
});

test("adding an existing name keeps the stored voice", () => {
	expect(addCharacter(book, ["Smith"]).tomas).toEqual(book.tomas);
});

test("empty name lists leave the book unchanged", () => {
	expect(addCharacter(book, ["  ", ""])).toBe(book);
});
