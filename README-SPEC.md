
# Test spec

Generated from the `describe` groups in `tests/*.test.ts` by `pnpm spec`.

<!-- test-spec:start -->
## Character name matching

- Any saved moniker finds its character regardless of letter case
- Character names match even when spaces and punctuation differ
- A leading article does not prevent a character match

## Adding characters

- Creating a character stores every supplied moniker and its voice
- Duplicate monikers are collapsed even when their case differs
- Adding a moniker merges it into the owning character and updates its voice
- An unknown moniker creates a separate character with the chosen voice
- A story name already owned by a character is not duplicated
- A new alias stays attached to the character that was chosen
- Re-adding an existing name leaves its stored voice unchanged
- Punctuation and spacing differences do not create duplicate characters
- Blank name lists leave the character book untouched

## Removing monikers

- Removing one moniker keeps the character and its remaining names
- Removing a character's last moniker deletes that character

## Story character labels

- A story mention is labelled with the moniker that actually appeared
- A dialogue tag names the speaker even when narration mentions a place

## Dictation level metering

- RMS measures the signal level of a sample block
- Silence calibration stays above the quiet floor and within bounds
- The level meter places the threshold at one third and clamps both ends

## Playback reading progress

- Remaining sentences are counted only for the message being played
- Sentences stay greyed out until playback of the queue finishes
- Read-out completes only when every sentence is revealed and streaming has stopped

## Playback ownership

- Playback stays held while a reply is streaming or waiting for speech

## Playback progress restore

- The last played sentence is found again after messages move during import

## Sentence splitting

- Titles and honorifics do not split a sentence
- A title at the start of quoted speech does not split the sentence
- Decimals do not split, and text without a terminator stays pending
- Line breaks still separate sentences

## Session audio encoding

- Audio bytes survive a base64 encode and decode round trip

## Session round trip

- An exported session preserves message text and attached audio
- A sentence's reader survives a session round trip

## Session validation

- Files from another app or an unsupported version are rejected
- Messages with unknown roles, missing text or invalid audio are rejected
- A sentence reader must be text

## Saved settings

- Empty storage falls back to default settings and volume
- Saved settings load back unchanged
- Older character saves are migrated to the current name-list format
- Corrupt stored settings are ignored instead of crashing

## Volume

- Volume is clamped between 0 and 1 and falls back when unparsable

## Silence threshold

- The silence threshold round-trips and rejects invalid values

## Readers toggle

- The Readers toggle round-trips and starts hidden

## Playback progress

- Saved playback progress round-trips and rejects malformed entries

## Story character lines

- Character-labelled lines are split from narration
- A narrator label stays narration and keeps its text
- Characters are deduplicated even when their names use different case
- Character names keep spaces, dots, apostrophes and hyphens
- Times, file paths and URLs are not mistaken for speakers
- Colons inside dialogue do not split off another speaker
- Blank lines and empty input produce no story lines

## Story dialogue tags

- A name after a quote is treated as the speaker
- The dialogue tag wins over a name spoken inside the quote
- A dialogue tag before the quote also identifies the speaker
- Curly quotes are attributed the same way as straight quotes
- Narration beside a quote keeps the narrator voice
- A pronoun tag refers to the most recently mentioned character
- A name before the quote beats a later pronoun tag
- A pronoun later in the sentence does not hide the tagged name
- A name that is also a common word still works in a dialogue tag

## Unattributed quotes

- An unattributed quote goes to the latest character mentioned
- The last name mentioned in narration owns the next bare quote
- An explicit dialogue tag overrides the latest narration mention
- Consecutive unattributed quotes keep the last speaker
- Unattributed quotes alternate between the last two characters mentioned
- Two unattributed quotes on one line alternate between the mentioned characters
- A tagged quote gives the next unattributed reply to the other character
- Alternation skips narration-only names such as places
- Alternation still works when both characters are saved monikers
- A pronoun tag does not consume the other character in the alternation
- A bare quote with no one mentioned stays narration

## Story cast membership

- The detected source line keeps the quote and its dialogue tag
- Narration names enter the cast only after they speak

## Saved monikers

- Known monikers are found in narration regardless of case
- A known moniker can identify the speaker in a dialogue tag
- A moniker's stored spelling is used even when the story changes its case
- A moniker does not match inside a longer word
- Punctuation around a moniker does not block a match
- Punctuation inside a moniker is optional when matching

## Story role tags

- A lowercase role in a dialogue tag still names the speaker
- A role tag maps to a character saved without its article
- An inline role beats an earlier mention even with a pronoun tag
- A name after a pronoun tag is the addressee, not the speaker

## Test spec extraction

- Test and it descriptions are extracted from source text
- Escaped quotes are kept and commented-out tests are ignored
- Descriptions are grouped under their describe block

## Test spec formatting

- Groups are formatted as Markdown sections
<!-- test-spec:end -->