import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appPortFromAgentsMd, e2eSectionOf, hasE2eSection } from './e2e-section.mjs';

const MD = '# P\n\nSee http://localhost:1111 here.\n\n## End-to-end testing\n\nStart: `x`\nApp at http://127.0.0.1:5173/ ok.\n\n## Other\nhttp://localhost:9999\n';

test('appPortFromAgentsMd reads the port inside the section only', () => {
  assert.equal(appPortFromAgentsMd(MD), 5173);
  assert.equal(appPortFromAgentsMd('## End-to-end testing\nhttp://0.0.0.0:80\n'), 80);
  assert.equal(appPortFromAgentsMd('# P\n\nhttp://localhost:1111\n'), null);
  assert.equal(appPortFromAgentsMd('## End-to-end testing\nno url\n## Other\nhttp://localhost:9999\n'), null);
});

test('hasE2eSection', () => {
  assert.equal(hasE2eSection(MD), true);
  assert.equal(hasE2eSection('# P\n## Other\n'), false);
});

test('e2eSectionOf: the heading through the line before the next ## , trimmed; null without one', () => {
  assert.equal(e2eSectionOf('# A\n\n## End-to-end testing\n\nx\n\n## Other\n'), '## End-to-end testing\n\nx');
  assert.equal(e2eSectionOf('## End-to-end testing\n- a\n'), '## End-to-end testing\n- a');
  assert.equal(e2eSectionOf('# A\n## Other\n'), null);
});
