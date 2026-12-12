const ABBREVIATIONS = new Set(["Mr", "Mrs", "Ms", "Dr", "Prof", "Sr", "Jr", "St"]);

export function takeSentences(buf: string): [string[], string] {
  const out: string[] = [];
  let start = 0;
  const re = /(?:[.!?…]+["')\]]*\s+|\n+)/g;
  for (let match = re.exec(buf); match; match = re.exec(buf)) {
    const word = /(\S+)$/.exec(buf.slice(start, match.index))?.[1] ?? "";
    const bare = word.replace(/^[^\p{L}]+/u, "");
    if (match[0][0] === "." && ABBREVIATIONS.has(bare)) continue;
    const end = match.index + match[0].length;
    const sentence = buf.slice(start, end).trim();
    if (sentence) out.push(sentence);
    start = end;
  }
  return [out, buf.slice(start)];
}
