import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const testsDir = join(root, "tests");
const readmePath = join(root, "README-SPEC.md");
const START = "<!-- test-spec:start -->";
const END = "<!-- test-spec:end -->";

function unescape(text) {
	return text.replace(/\\(["'`\\])/g, "$1");
}

// Reads the description out of a line such as test("name", () => { ... }).
// shortcut: only single-line titles are found, extend if a title wraps.
export function extractDescriptions(source) {
	const descriptions = [];
	for (const line of source.split(/\r?\n/)) {
		const trimmed = line.trimStart();
		if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
		const match = /^(?:test|it)\(\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(
			trimmed,
		);
		if (match) descriptions.push(unescape(match[2]));
	}
	return descriptions;
}

// Tests are grouped by the top-level describe block around them.
export function extractGroups(source) {
	const groups = [];
	let current = null;
	for (const line of source.split(/\r?\n/)) {
		const trimmed = line.trimStart();
		if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
		const describeMatch = /^describe\(\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(
			trimmed,
		);
		if (describeMatch) {
			current = { name: unescape(describeMatch[2]), descriptions: [] };
			groups.push(current);
			continue;
		}
		const testMatch = /^(?:test|it)\(\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(
			trimmed,
		);
		if (testMatch) {
			if (!current) {
				current = { name: "Ungrouped", descriptions: [] };
				groups.push(current);
			}
			current.descriptions.push(unescape(testMatch[2]));
			continue;
		}
		// A top-level closing brace ends the describe block.
		if (line === "});") current = null;
	}
	return groups.filter((group) => group.descriptions.length > 0);
}

export function formatSpec(groups) {
	return groups
		.map(
			({ name, descriptions }) =>
				`## ${name}\n\n${descriptions.map((description) => `- ${description}`).join("\n")}`,
		)
		.join("\n\n");
}

export async function collectGroups() {
	const entries = await readdir(testsDir);
	const groups = [];
	for (const file of entries.filter((name) => name.endsWith(".test.ts")).sort()) {
		const source = await readFile(join(testsDir, file), "utf8");
		groups.push(...extractGroups(source));
	}
	return groups;
}

export async function updateReadme() {
	const groups = await collectGroups();
	const block = `${START}\n${formatSpec(groups)}\n${END}`;
	const readme = await readFile(readmePath, "utf8");
	const start = readme.indexOf(START);
	const end = readme.indexOf(END);
	if (start < 0 || end < start)
		throw new Error(`README.md needs ${START} and ${END}`);
	await writeFile(
		readmePath,
		readme.slice(0, start) + block + readme.slice(end + END.length),
	);
	return groups.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const count = await updateReadme();
	console.log(`Updated README test spec with ${count} functional groups.`);
}
