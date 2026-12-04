export type StoryLine = { speaker: string | null; text: string };

export type Story = {
  lines: StoryLine[];
  /** Characters who speak, in first-spoken order, with the first spelling seen. */
  characters: string[];
};

// A character line is `Name: text`. Names may contain spaces, dots, apostrophes
// and hyphens but must start with a letter, which keeps times and URLs out.
// A title is required after the colon, so Windows paths do not match either.
// shortcut: screenplay-style names on their own line are narration, extend the parser if needed.
const CHARACTER_LINE = /^([\p{L}][\p{L}\p{N} .'’-]{0,38}):\s+(.+)$/u;

// Straight or curly double quotes; single quotes are left alone because they
// are ambiguous with apostrophes.
const QUOTED = /"[^"\n]*"|“[^”\n]*”/g;

// A capitalised word, unless it starts inside a path or URL.
const NAME = /(?<![\p{L}\\/\\])[\p{Lu}][\p{L}'’-]*/gu;

// Words that are capitalised by position rather than being names.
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

// Verbs that introduce dialogue, used to find the speaker next to them.
const SPEECH_WORDS =
  "said|says|asked|asks|replied|replies|answered|answers|mumbled|mumbles|muttered|murmured|whispered|whispers|shouted|shouts|yelled|yells|cried|cries|exclaimed|added|continued|laughed|sighed|snapped|grumbled|growled|stammered";
const SPEECH_VERB = new RegExp(`\\b(?:${SPEECH_WORDS})\\b`, "i");
// `she said` / `said he` refers to whoever was mentioned last, not to a name
// that happens to appear later in the same sentence.
const PRONOUN_TAG = new RegExp(
  `\\b(?:he|she|they)\\s+(?:${SPEECH_WORDS})\\b|\\b(?:${SPEECH_WORDS})\\s+(?:he|she|they)\\b`,
  "i",
);

// In a dialogue tag a name may also be a common word ("Will said", "May
// asked"), so only clear non-names are rejected there.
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
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

// Case-insensitive whole-name matcher for the monikers saved in settings, so
// narration like "the engineer" can name a character written lower-case.
function aliasTable(names: string[]): AliasTable | null {
  const display = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim();
    if (name) display.set(name.toLowerCase(), name);
  }
  if (display.size === 0) return null;
  // Longest first so "the engineer" wins over a bare "engineer".
  const source = [...display.keys()]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return {
    pattern: new RegExp(`(?<![\\p{L}])(${source})(?![\\p{L}])`, "giu"),
    display,
  };
}

// Alternating narration and quoted dialogue, in source order.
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

// Capitalised name-like words in a piece of text, plus any known monikers, in
// order. An alias beats a capitalised word at the same position.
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
      const display = aliases.display.get(match[0].toLowerCase());
      if (!display) continue;
      const start = match.index ?? 0;
      spans.push([start, start + match[0].length]);
      found.set(start, display);
    }
    // A moniker owns its whole span, so a capitalised word inside it does not
    // become a separate mention.
    for (const index of [...found.keys()]) {
      if (spans.some(([start, end]) => index > start && index < end))
        found.delete(index);
    }
  }
  return [...found]
    .sort((a, b) => a[0] - b[0])
    .map(([index, name]) => ({ name, index }));
}

// Finds the speaker named by a dialogue tag: the name nearest a speech verb,
// otherwise the first name after the closing quote or the last name before it.
function attributionName(
  line: string,
  aliases: AliasTable | null,
  latest: string | null,
): string | null {
  const outside = line.replace(QUOTED, (quote) => " ".repeat(quote.length));

  const open = line.search(/["“]/);

  const pronoun = PRONOUN_TAG.exec(outside);
  if (pronoun) {
    // A pronoun tag points back at the latest mention. A name earlier in the
    // same sentence is that mention; otherwise fall back to the caller's latest.
    const before = mentions(outside.slice(0, pronoun.index), aliases);
    if (before.length) return before[before.length - 1].name;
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
  }

  // Positional fallbacks only make sense for a single quote; with several, the
  // quotes alternate between the last two mentions instead.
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

// Splits pasted prose into narrator and character lines. Explicit `Name:` lines
// win; quoted lines use a dialogue tag or the last character mentioned; other
// lines are narration and update that latest mention. Consecutive unattributed
// quotes alternate between the last two mentioned characters.
export function parseStory(text: string, monikers: string[] = []): Story {
  const aliases = aliasTable(monikers);
  const lines: StoryLine[] = [];
  const characters: string[] = [];
  const seen = new Set<string>();
  let latest: string | null = null;
  let previous: string | null = null;
  let replyExpected = false;

  const addCharacter = (name: string) => {
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      characters.push(name);
    }
  };

  // Keep the two most recent distinct mentions, most recent in `latest`.
  const remember = (name: string) => {
    if (latest?.toLowerCase() === name.toLowerCase()) return;
    previous = latest;
    latest = name;
  };

  // Narration names update the mention history but do not speak on their own,
  // so they join the cast only once a line is attributed to them.
  const rememberMentions = (body: string) => {
    const found = mentions(body, aliases);
    if (!found.length) return;
    for (const mention of found) remember(mention.name);
    replyExpected = false;
  };

  // First unattributed quote takes the latest mention, later ones take the
  // other of the last two, so an exchange keeps alternating.
  const unattributedSpeaker = (): string | null => {
    const speaker = replyExpected && previous ? previous : latest;
    if (speaker) {
      remember(speaker);
      replyExpected = true;
    }
    return speaker;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    const match = CHARACTER_LINE.exec(line);
    const name = match?.[1].trim();

    if (match && name?.toLowerCase() === "narrator") {
      const body = match[2].trim();
      lines.push({ speaker: null, text: body });
      rememberMentions(body);
      continue;
    }

    if (match && name) {
      const body = match[2].trim();
      lines.push({ speaker: name, text: body });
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
          lines.push({ speaker, text: body });
          continue;
        }
        if (!/[\p{L}\p{N}]/u.test(body)) continue; // punctuation between quotes
        lines.push({ speaker: null, text: body });
        rememberMentions(body);
      }
      // A trailing "said Tomas" re-mentions the speaker, so the next bare quote
      // is the other character rather than the same one.
      if (tagged && sameName(latest, tagged)) replyExpected = true;
      continue;
    }

    lines.push({ speaker: null, text: line });
    rememberMentions(line);
  }

  return { lines, characters };
}
