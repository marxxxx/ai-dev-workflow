// JSONC reader for the project-owned .devcontainer/devcontainer.json: `//` and `/* */` comments
// and trailing commas are allowed, as in VS Code. Leaf module.

/** Parse JSONC `text`; a syntax error names `label`. */
export function parseJsonc(text, label) {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i += 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
    } else {
      out += c;
      i += 1;
    }
  }
  // Comments are gone and strings are intact: a comma followed only by whitespace and a closer is trailing.
  const cleaned = out.replace(/("(?:[^"\\]|\\.)*")|,(\s*[}\]])/g, (m, str, closer) => (str ?? closer));
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    throw new Error(`${label}: invalid JSON (${e.message})`);
  }
}

// --- Scanning (positions only; callers edit the text around them, so comments and formatting stay) ---

/** Index after whitespace and comments starting at `i`. */
export function skipTrivia(text, i) {
  while (i < text.length) {
    if (/\s/.test(text[i])) i++;
    else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; }
    else if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; }
    else break;
  }
  return i;
}

/** Index just after the string literal that starts at `i`. */
export function stringEnd(text, i) {
  for (i++; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i + 1;
  }
  return text.length;
}

/** Index just after the value (string, object, array or literal) that starts at `i`. */
export function valueEnd(text, i) {
  if (text[i] === '"') return stringEnd(text, i);
  if (text[i] !== '{' && text[i] !== '[') {
    while (i < text.length && !/[\s,\]}/]/.test(text[i])) i++;
    return i;
  }
  let depth = 0;
  while (i < text.length) {
    const j = skipTrivia(text, i);
    if (j !== i) { i = j; continue; }
    const c = text[i];
    if (c === '"') { i = stringEnd(text, i); continue; }
    if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { depth--; if (depth === 0) return i + 1; }
    i++;
  }
  return text.length;
}

/** `{ start, end }` of the value of top-level `key` in the document's object, or null. */
export function topLevelValue(text, key) {
  let i = skipTrivia(text, 0);
  if (text[i] !== '{') return null;
  i = skipTrivia(text, i + 1);
  while (text[i] === '"') {
    const keyEnd = stringEnd(text, i);
    const colon = skipTrivia(text, keyEnd);
    if (text[colon] !== ':') return null;
    const start = skipTrivia(text, colon + 1);
    const end = valueEnd(text, start);
    if (JSON.parse(text.slice(i, keyEnd)) === key) return { start, end };
    i = skipTrivia(text, end);
    if (text[i] !== ',') return null;
    i = skipTrivia(text, i + 1);
  }
  return null;
}

/** The comments in `text` from `i` to `to` (only whitespace and comments lie between), each without its line break. */
function commentsIn(text, i, to) {
  const comments = [];
  while (i < to) {
    if (/\s/.test(text[i])) { i++; continue; }
    const end = text.startsWith('//', i) ? (text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i))
      : (text.indexOf('*/', i + 2) < 0 ? text.length : text.indexOf('*/', i + 2) + 2);
    comments.push(text.slice(i, end).trimEnd());
    i = end;
  }
  return comments;
}

/** Index after the comments that follow `i` on its line when nothing but its line break comes after them; else `i`. */
export function sameLineComments(text, i) {
  let j = i;
  for (;;) {
    while (text[j] === ' ' || text[j] === '\t') j++;
    if (text.startsWith('//', j)) { while (j < text.length && text[j] !== '\n') j++; return text[j - 1] === '\r' ? j - 1 : j; }
    if (!text.startsWith('/*', j)) break;
    const e = text.indexOf('*/', j + 2);
    if (e < 0 || text.slice(j, e).includes('\n')) return i;
    j = e + 2;
  }
  return j >= text.length || text[j] === '\n' || text[j] === '\r' ? j : i;
}

/**
 * `[{ start, end, trailing }]` of the elements of the array whose `[` is at `open`, without the separators.
 * A comment on the lines before an element belongs to that element (`start` includes it). The comments
 * between an element and its comma, and those after the comma (or after the last element) up to the end of
 * its line, are the element's `trailing` comments (their texts); `trailEnd` is where they end.
 */
export function arrayElements(text, open) {
  const elements = [];
  let i = open + 1;
  while (i < text.length) {
    let start = i;
    while (start < text.length && /\s/.test(text[start])) start++;
    const value = skipTrivia(text, start);
    if (value >= text.length || text[value] === ']') break;
    const end = valueEnd(text, value);
    const sep = skipTrivia(text, end);
    const comma = text[sep] === ',';
    const trailEnd = sameLineComments(text, comma ? sep + 1 : end);
    const trailing = [...(comma ? commentsIn(text, end, sep) : []), ...commentsIn(text, comma ? sep + 1 : end, trailEnd)];
    elements.push({ start, end, trailing, trailEnd });
    if (!comma) break;
    i = trailEnd;
  }
  return elements;
}
