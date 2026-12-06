// engine/strings.js — UI text table (no DOM). strings/en.json is loaded by the glue (index.html) and handed to setStrings;
// in-world text (signs) references keys, never literals (tools/level-lint.js checks the keys exist and fit). A missing key
// draws no text: the icon alone still reads (the player is a non-reader).
let TABLE = {};
/** Install a key -> text table (null / non-object = empty). */
export function setStrings(table) { TABLE = table && typeof table === 'object' ? table : {}; }
/** Text for a key, '' when unknown. */
export const str = key => (key != null && typeof TABLE[key] === 'string' ? TABLE[key] : '');
