// Titles and suffixes that end with a dot without ending a sentence.
// shortcut: fixed list; acronyms like "U.S." still split, extend if it matters.
const ABBREVIATIONS = new Set(["Mr", "Mrs", "Ms", "Dr", "Prof", "Sr", "Jr", "St"]);

// Pulls off complete sentences so they can be synthesized while the reply streams.
// Punctuation only ends a sentence when followed by whitespace, so "3.14" and
// buffer boundaries right after a decimal point don't split it.
export function takeSentences(buf: string): [string[], string] {
  const out: string[] = [];
  let start = 0;
  const re = /(?:[.!?…]+["')\]]*\s+|\n+)/g;
  for (let match = re.exec(buf); match; match = re.exec(buf)) {
    const word = /(\S+)$/.exec(buf.slice(start, match.index))?.[1] ?? "";
    // Opening quotes stay attached to the token, so `"Mr.` must still count as a title.
    const bare = word.replace(/^[^\p{L}]+/u, "");
    if (match[0][0] === "." && ABBREVIATIONS.has(bare)) continue; // "Mr. Smith" is one sentence
    const end = match.index + match[0].length;
    const sentence = buf.slice(start, end).trim();
    if (sentence) out.push(sentence);
    start = end;
  }
  return [out, buf.slice(start)];
}
