import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonc } from './jsonc.mjs';

test('parseJsonc: comments, trailing commas, // inside strings', () => {
  const text = `// header
{
  /* block */ "url": "https://example.com/a//b", // tail
  "list": [1, 2, ], "s": "a,]b", "q": "say \\"hi\\" // not a comment",
  "o": { "k": 1, },
}`;
  assert.deepEqual(parseJsonc(text, 'x'), {
    url: 'https://example.com/a//b', list: [1, 2], s: 'a,]b', q: 'say "hi" // not a comment', o: { k: 1 },
  });
});

test('parseJsonc: an error names the label', () => {
  assert.throws(() => parseJsonc('{ nope', 'my.json'), /my\.json/);
});
