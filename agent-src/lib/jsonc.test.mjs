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

import { topLevelValue, arrayElements } from './jsonc.mjs';

test('topLevelValue: the span of a top-level value, not of a nested key with the same name', () => {
  const text = '// c\n{ "a": { "b": 1 }, /* x */ "b": [1, "]"] , "s": "v" }';
  const at = (key) => { const s = topLevelValue(text, key); return s && text.slice(s.start, s.end); };
  assert.equal(at('b'), '[1, "]"]');
  assert.equal(at('a'), '{ "b": 1 }');
  assert.equal(at('s'), '"v"');
  assert.equal(topLevelValue(text, 'missing'), null);
});

test('arrayElements: element spans without separators; leading comments belong to the element', () => {
  const text = '[\n  // first\n  { "x": "a,b" },\n  "s", /* c */ 3,\n]';
  const spans = arrayElements(text, 0).map(({ start, end }) => text.slice(start, end));
  assert.deepEqual(spans, ['// first\n  { "x": "a,b" }', '"s"', '/* c */ 3']);
  assert.deepEqual(arrayElements('[ ]', 0), []);
});

test('arrayElements: comments before the comma and after it on the same line trail the element', () => {
  const text = '[\n  "a" /* b */, // a note\n  "c", /* lead */ "d" // last\n  // tail\n]';
  const els = arrayElements(text, 0);
  assert.deepEqual(els.map(({ start, end }) => text.slice(start, end)), ['"a"', '"c"', '/* lead */ "d"']);
  assert.deepEqual(els.map((e) => e.trailing), [['/* b */', '// a note'], [], ['// last']]);
  assert.equal(text.slice(els.at(-1).trailEnd).trim(), '// tail\n]');
});
