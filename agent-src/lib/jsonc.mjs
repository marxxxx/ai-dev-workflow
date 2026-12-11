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
