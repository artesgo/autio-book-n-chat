import { describe, expect, test } from "vitest";
import {
	addCharacter,
	applyPersonas,
	findCharacter,
	projectCharacters,
	removeMoniker,
	setPersona,
	storyName,
} from "../src/characters";
import { parseStory } from "../src/story";

const book = {
	tomas: { names: ["Tomas", "Smith", "Engineer"], voice: "lola" },
	mara: { names: ["Mara"], voice: "ryan" },
};

describe("Character name matching", () => {
	test("Any saved moniker finds its character regardless of letter case", () => {
		expect(findCharacter(book, "smith")?.key).toBe("tomas");
		expect(findCharacter(book, "ENGINEER")?.character.voice).toBe("lola");
		expect(findCharacter(book, "Mara")?.key).toBe("mara");
		expect(findCharacter(book, "Nobody")).toBeNull();
	});

	test("Character names match even when spaces and punctuation differ", () => {
		const doctor = {
			"dr. smith": { names: ["Dr. Smith", "Doc"], voice: "ryan" },
		};
		expect(findCharacter(doctor, "Dr Smith")?.character.voice).toBe("ryan");
		expect(findCharacter(doctor, "dr-smith!")?.character.voice).toBe("ryan");
		expect(findCharacter(doctor, "doc.")?.character.voice).toBe("ryan");
		expect(findCharacter(doctor, "")).toBeNull();
	});

	test("A leading article does not prevent a character match", () => {
		const book = { engineer: { names: ["Engineer"], voice: "ryan" } };
		expect(findCharacter(book, "the engineer")?.character.voice).toBe("ryan");
		expect(findCharacter(book, "The Engineer.")?.character.voice).toBe("ryan");
	});
});

describe("Adding characters", () => {
	test("Creating a character stores every supplied moniker and its voice", () => {
		const next = addCharacter({}, ["Tomas", "Smith", "Engineer"], "lola");
		expect(next).toEqual({
			tomas: { names: ["Tomas", "Smith", "Engineer"], voice: "lola" },
		});
	});

	test("Duplicate monikers are collapsed even when their case differs", () => {
		expect(addCharacter({}, ["Tomas", "tomas", "Smith"])).toEqual({
			tomas: { names: ["Tomas", "Smith"], voice: "" },
		});
	});

	test("Adding a moniker merges it into the owning character and updates its voice", () => {
		const next = addCharacter(book, ["Tomas", "T. Smith"], "alba");
		expect(next.tomas.names).toEqual(["Tomas", "Smith", "Engineer", "T. Smith"]);
		expect(next.tomas.voice).toBe("alba");
	});

	test("An unknown moniker creates a separate character with the chosen voice", () => {
		expect(addCharacter(book, ["T. Smith"], "alba")).toEqual({
			...book,
			"t. smith": { names: ["T. Smith"], voice: "alba" },
		});
	});

	test("A story name already owned by a character is not duplicated", () => {
		const next = addCharacter(
			{ engineer: { names: ["Engineer"], voice: "ryan" } },
			["Engineer", "the engineer"],
			"ryan",
		);
		expect(next).toEqual({
			engineer: { names: ["Engineer"], voice: "ryan" },
		});
	});

	test("A new alias stays attached to the character that was chosen", () => {
		const next = addCharacter(
			{ engineer: { names: ["Engineer"], voice: "ryan" } },
			["Engineer", "Harding"],
			"ryan",
		);
		expect(Object.keys(next)).toEqual(["engineer"]);
		expect(next.engineer.names).toEqual(["Engineer", "Harding"]);
		expect(next.engineer.voice).toBe("ryan");
	});

	test("Re-adding an existing name leaves its stored voice unchanged", () => {
		expect(addCharacter(book, ["Smith"]).tomas).toEqual(book.tomas);
	});

	test("Punctuation and spacing differences do not create duplicate characters", () => {
		expect(addCharacter(book, ["smith"])).toEqual(book);
		const next = addCharacter({}, ["Dr. Smith", "Dr Smith"]);
		expect(next).toEqual({
			"dr. smith": { names: ["Dr. Smith"], voice: "" },
		});
	});

	test("Blank name lists leave the character book untouched", () => {
		expect(addCharacter(book, ["  ", ""])).toBe(book);
	});
});

describe("Character personas", () => {
	test("Editing a persona creates the character with no voice", () => {
		expect(setPersona({}, "Mara", "personality", "Wry")).toEqual({
			mara: { names: ["Mara"], voice: "", personality: "Wry" },
		});
		expect(
			setPersona(book, "Smith", "description", "A thief.").tomas,
		).toEqual({ ...book.tomas, description: "A thief." });
	});

	test("Merging names keeps the persona", () => {
		const withPersona = setPersona(book, "Tomas", "personality", "Loyal");
		expect(addCharacter(withPersona, ["T. Smith"], "alba").tomas.personality).toBe(
			"Loyal",
		);
	});

	test("Personas travel in the project, voices stay local", () => {
		const local = {
			...book,
			mara: { ...book.mara, personality: "Wry", description: "A thief." },
		};
		const stored = projectCharacters(local);
		expect(stored).toEqual([
			{ name: "Tomas" },
			{ name: "Mara", personality: "Wry", description: "A thief." },
		]);
		// A fresh machine has no voices; the persona still lands on the right name.
		const merged = applyPersonas({}, stored);
		expect(merged.mara).toEqual({
			names: ["Mara"],
			voice: "",
			personality: "Wry",
			description: "A thief.",
		});
		// An existing voice survives the merge.
		expect(applyPersonas(book, stored).mara.voice).toBe("ryan");
	});
});

describe("Removing monikers", () => {
	test("Removing one moniker keeps the character and its remaining names", () => {
		expect(removeMoniker(book, "Smith").tomas).toEqual({
			names: ["Tomas", "Engineer"],
			voice: "lola",
		});
		expect(findCharacter(removeMoniker(book, "Smith"), "Smith")).toBeNull();
	});

	test("Removing a character's last moniker deletes that character", () => {
		expect(removeMoniker(book, "Mara")).toEqual({
			tomas: book.tomas,
		});
		expect(removeMoniker(book, "Nobody")).toBe(book);
	});
});

describe("Story character labels", () => {
	test("A story mention is labelled with the moniker that actually appeared", () => {
		const merged = {
			engineer: { names: ["Richmond", "Engineer"], voice: "ryan" },
		};
		// The story says "Engineer"; the cast must not fall back to Richmond.
		expect(storyName(merged, "Engineer")).toBe("Engineer");
		expect(storyName(merged, "the engineer")).toBe("Engineer");
		// A mention of Richmond itself still shows Richmond.
		expect(storyName(merged, "Richmond")).toBe("Richmond");
		expect(storyName({}, "Richmond")).toBe("Richmond");
	});

	test("A dialogue tag names the speaker even when narration mentions a place", () => {
		const passage = `“See, Mr. Smith, a grain of corn.”
	And he showed his companions a single gram which had got into the lining of his waistcoat through a hole in his pocket. Pencroff had given him some ringdoves in Richmond, and in feeding them one of the grains had remained in his pocket.
	“A grain of corn?” said the engineer, quickly.

	“Yes, sir; but only one.”`;
		const story = parseStory(passage, ["Engineer", "Pencroff", "Sailor", "Herbert", "Spilett", "Smith",]);
		expect(story.characters).toEqual([
			"Engineer",
		]);
		expect(story.characters).not.toContain("Richmond");
	});
});
