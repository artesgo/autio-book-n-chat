import { describe, expect, test } from "vitest";
import { applyReword, lineBody, rewordPrompt } from "../src/reword";

describe("Reword prompts", () => {
	test("The speaker prefix stays out of what the model sees", () => {
		expect(lineBody('Mara: "Stay a while."')).toBe('"Stay a while."');
		expect(lineBody("The lantern swayed.")).toBe("The lantern swayed.");
	});

	test("Narration is reworded without a persona", () => {
		const prompt = rewordPrompt("The lantern swayed.", null, {
			personality: "Wry",
			description: "A thief.",
		});
		expect(prompt.system).toContain("narration");
		expect(prompt.system).not.toContain("Personality:");
		expect(prompt.user).toBe("The lantern swayed.");
	});

	test("A dialogue prompt carries only the fields that exist", () => {
		const withPersona = rewordPrompt("Go.", "Mara", {
			personality: "Wry",
			description: "A thief.",
		});
		expect(withPersona.system).toContain("voice of Mara");
		expect(withPersona.system).toContain("Personality: Wry");
		expect(withPersona.system).toContain("Description: A thief.");

		const bare = rewordPrompt("Go.", "Mara", {});
		expect(bare.system).toContain("voice of Mara");
		expect(bare.system).not.toContain("Personality:");
		expect(bare.system).not.toContain("Description:");
	});
});

describe("Reword replies", () => {
	test("The prefix and the original quote style are put back", () => {
		expect(applyReword('Mara: "Stay."', '"Sit."', "Mara")).toBe(
			'Mara: "Sit."',
		);
		expect(applyReword("“Stay.”", "Sit.", null)).toBe("“Sit.”");
		expect(applyReword("The lantern swayed.", "The lantern rocked.", null)).toBe(
			"The lantern rocked.",
		);
	});

	test("An echoed label, extra lines and wrapping quotes are cleaned", () => {
		expect(
			applyReword("Mara: Stay.", "Mara: “Wait.”\nI mean it.", "Mara"),
		).toBe("Mara: Wait.");
	});

	test("An empty or unusable reply changes nothing", () => {
		expect(applyReword("Mara: Stay.", "  ", "Mara")).toBeNull();
		expect(applyReword("Mara: Stay.", '""', "Mara")).toBeNull();
	});
});
