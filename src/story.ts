import { findCharacter, nameKey, storyName, type CharacterBook } from "./characters";

export type StoryLine = { speaker: string | null; text: string };

export type Story = {
  lines: StoryLine[];
  characters: string[];
  sources: Record<string, string>;
  lineSources: number[];
};

const CHARACTER_LINE = /^([\p{L}][\p{L}\p{N} .'’-]{0,38}):\s+(.+)$/u;

const QUOTED = /"[^"\n]*"|“[^”\n]*”/g;

const NAME = /(?<![\p{L}\\/\\])[\p{Lu}][\p{L}'’-]*/gu;

const STOPWORDS = new Set([
  "a", "an", "the", "i", "you", "he", "she", "it", "we", "they",
  "me", "him", "her", "us", "them", "my", "your", "his", "its", "our",
  "their", "mine", "yours", "hers", "ours", "theirs", "myself", "yourself",
  "himself", "herself", "itself", "ourselves", "yourselves", "themselves",
  "this", "that", "these", "those", "who", "whom", "whose", "which", "what",
  "someone", "something", "anyone", "everyone", "nobody", "nothing",
  "and", "but", "or", "nor", "so", "yet", "for", "if", "then", "than",
  "because", "as", "while", "when", "where", "before", "after", "until",
  "since", "though", "although", "however", "meanwhile", "suddenly",
  "later", "now", "once", "again", "still", "just", "even", "only", "very",
  "too", "also", "not", "no", "yes", "oh", "ah", "hey", "hi", "hello",
  "well", "okay", "ok", "please", "thanks", "thank", "goodbye", "goodnight",
  "is", "are", "was", "were", "be", "been", "being", "am", "do", "does",
  "did", "have", "has", "had", "will", "would", "can", "could", "shall",
  "should", "may", "might", "must",
  "i'm", "i've", "i'll", "i'd", "don't", "doesn't", "didn't", "isn't",
  "aren't", "wasn't", "weren't", "can't", "couldn't", "won't", "wouldn't",
  "shouldn't", "it's", "he's", "she's", "they're", "we're", "you're",
  "that's", "there's", "what's", "let's",
  "mr", "mrs", "ms", "dr", "prof", "st", "sir", "madam",
]);

const SPEECH_WORDS =
  "said|says|asked|asks|replied|replies|answered|answers|mumbled|mumbles|muttered|murmured|whispered|whispers|shouted|shouts|yelled|yells|cried|cries|exclaimed|added|continued|laughed|sighed|snapped|grumbled|growled|stammered";
const SPEECH_VERB = new RegExp(`\\b(?:${SPEECH_WORDS})\\b`, "i");
const PRONOUN_TAG = new RegExp(
  `\\b(?:he|she|they)\\s+(?:${SPEECH_WORDS})\\b|\\b(?:${SPEECH_WORDS})\\s+(?:he|she|they)\\b`,
  "i",
);

const ROLE_TAG = new RegExp(
  `\\b(?:${SPEECH_WORDS})\\s+((?:the|a|an)\\s+[\\p{L}][\\p{L}'’-]*)(?=\\s*[,.;:!?"”]|\\s*$)`,
  "iu",
);

const NON_NAMES = new Set([
  "a", "an", "the", "i", "you", "he", "she", "it", "we", "they",
  "me", "him", "her", "us", "them", "my", "your", "his", "its", "our",
  "their", "this", "that", "these", "those", "there", "here",
  "and", "but", "or", "nor", "so", "yet", "for", "if", "then", "than",
  "as", "when", "where", "while", "because", "though", "although", "however",
  "mr", "mrs", "ms", "dr", "prof", "st", "sir", "madam",
]);

type Mention = { name: string; index: number };
type Segment = { text: string; quoted: boolean };

type AliasTable = { pattern: RegExp; display: Map<string, string> };

function sameName(a: string | null, b: string | null): boolean {
  return !!a && !!b && nameKey(a) === nameKey(b);
}

function aliasTable(names: string[]): AliasTable | null {
  const display = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim();
    const key = nameKey(name);
    if (key) display.set(key, name);
  }
  if (display.size === 0) return null;
  const source = [...display.values()]
    .sort((a, b) => nameKey(b).length - nameKey(a).length)
    .map((name) =>
      (name.match(/[\p{L}\p{N}]+/gu) ?? [])
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^\\p{L}\\p{N}]*"),
    )
    .join("|");
  return {
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}])(${source})(?![\\p{L}\\p{N}])`,
      "giu",
    ),
    display,
  };
}

function segments(line: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const match of line.matchAll(QUOTED)) {
    if (match.index > at) {
      out.push({ text: line.slice(at, match.index), quoted: false });
    }
    out.push({ text: match[0], quoted: true });
    at = match.index + match[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at), quoted: false });
  return out;
}

function mentions(
  text: string,
  aliases: AliasTable | null,
  allowAmbiguous = false,
): Mention[] {
  const found = new Map<number, string>();
  for (const match of text.matchAll(NAME)) {
    const name = match[0].replace(/['’]s$/i, "");
    if (name.length < 2) continue;
    const lower = name.toLowerCase();
    const base = lower.split(/['’]/)[0];
    const blocked = allowAmbiguous ? NON_NAMES : STOPWORDS;
    if (blocked.has(lower) || blocked.has(base)) continue;
    found.set(match.index ?? 0, name);
  }
  if (aliases) {
    const spans: Array<[number, number]> = [];
    for (const match of text.matchAll(aliases.pattern)) {
      const display = aliases.display.get(nameKey(match[0]));
      if (!display) continue;
      const start = match.index ?? 0;
      spans.push([start, start + match[0].length]);
      found.set(start, display);
    }
    for (const index of [...found.keys()]) {
      if (spans.some(([start, end]) => index > start && index < end))
        found.delete(index);
    }
  }
  return [...found]
    .sort((a, b) => a[0] - b[0])
    .map(([index, name]) => ({ name, index }));
}

function attributionName(
  line: string,
  aliases: AliasTable | null,
  latest: string | null,
): string | null {
  const outside = line.replace(QUOTED, (quote) => " ".repeat(quote.length));

  const open = line.search(/["“]/);

  const pronoun = PRONOUN_TAG.exec(outside);
  if (pronoun) {
    const before = mentions(outside.slice(0, pronoun.index), aliases);
    if (before.length) return before[before.length - 1].name;

    const verb = SPEECH_VERB.exec(outside);
    if (verb) {
      const subject = mentions(outside.slice(0, verb.index), aliases);
      if (subject.length) return subject[subject.length - 1].name;
      const role = ROLE_TAG.exec(outside);
      if (role) return role[1];
    }
    return latest;
  }

  const verb = SPEECH_VERB.exec(outside);
  if (verb) {
    let best: Mention | null = null;
    for (const mention of mentions(outside, aliases, true)) {
      if (
        best === null ||
        Math.abs(mention.index - verb.index) < Math.abs(best.index - verb.index)
      ) {
        best = mention;
      }
    }
    if (best) return best.name;
    const role = ROLE_TAG.exec(outside);
    if (role) return role[1];
  }

  if ((line.match(QUOTED)?.length ?? 0) > 1) return null;

  const close = Math.max(line.lastIndexOf('"'), line.lastIndexOf("”"));
  if (close >= 0) {
    const after = mentions(line.slice(close + 1), aliases);
    if (after.length) return after[0].name;
  }

  if (open > 0) {
    const before = mentions(line.slice(0, open), aliases);
    if (before.length) return before[before.length - 1].name;
  }

  return null;
}

export function parseStory(text: string, monikers: string[] = []): Story {
  const aliases = aliasTable(monikers);
  const lines: StoryLine[] = [];
  const characters: string[] = [];
  const sources: Record<string, string> = {};
  const lineSources: number[] = [];
  const seen = new Set<string>();
  let latest: string | null = null;
  let previous: string | null = null;
  let replyExpected = false;
  let currentLine = "";

  const addCharacter = (name: string) => {
    const key = nameKey(name);
    if (!sources[key]) sources[key] = currentLine;
    if (!seen.has(key)) {
      seen.add(key);
      characters.push(name);
    }
  };

  const remember = (name: string) => {
    if (latest && nameKey(latest) === nameKey(name)) return;
    previous = latest;
    latest = name;
  };

  const rememberMentions = (body: string) => {
    const found = mentions(body, aliases);
    if (!found.length) return;
    for (const mention of found) remember(mention.name);
    replyExpected = false;
  };

  const unattributedSpeaker = (): string | null => {
    const speaker = replyExpected && previous ? previous : latest;
    if (speaker) {
      remember(speaker);
      replyExpected = true;
    }
    return speaker;
  };

  const rawLines = text.split(/\r?\n/);
  for (let index = 0; index < rawLines.length; index++) {
    const raw = rawLines[index];
    const line = raw.trim();
    if (!line) continue;
    currentLine = line;
    const push = (speaker: string | null, body: string) => {
      lines.push({ speaker, text: body });
      lineSources.push(index);
    };

    const match = CHARACTER_LINE.exec(line);
    const name = match?.[1].trim();

    if (match && name && nameKey(name) === "narrator") {
      const body = match[2].trim();
      push(null, body);
      rememberMentions(body);
      continue;
    }

    if (match && name) {
      const body = match[2].trim();
      push(name, body);
      addCharacter(name);
      remember(name);
      replyExpected = false;
      continue;
    }

    const parts = segments(line);
    if (parts.some((part) => part.quoted)) {
      const tagged = attributionName(line, aliases, latest);
      for (const part of parts) {
        const body = part.text.trim();
        if (!body) continue;
        if (part.quoted) {
          const speaker = tagged ?? unattributedSpeaker();
          if (tagged) {
            remember(tagged);
            replyExpected = true;
          }
          if (speaker) addCharacter(speaker);
          push(speaker, body);
          continue;
        }
        if (!/[\p{L}\p{N}]/u.test(body)) continue;
        push(null, body);
        rememberMentions(body);
      }
      if (tagged && sameName(latest, tagged)) {
        const other = previous;
        const otherSpeaks =
          !aliases ||
          (other !== null &&
            (seen.has(nameKey(other)) ||
              aliases.display.has(nameKey(other))));
        if (otherSpeaks) replyExpected = true;
      }
      continue;
    }

    push(null, line);
    rememberMentions(line);
  }

  return { lines, characters, sources, lineSources };
}

export function castCharacters(story: Story, book: CharacterBook): string[] {
  const seen = new Set<string>();
  return story.characters
    .filter((name) => {
      const key = findCharacter(book, name)?.key ?? nameKey(name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((name) => storyName(book, name));
}
