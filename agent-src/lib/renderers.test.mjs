import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { RENDERERS, smokeCheck } from './renderers.mjs';

test('OpenCode 2 agent: .opencode/agents/<name>.md with description, mode, model; no temperature', () => {
  const unit = {
    name: 'reviewer',
    manifest: {
      name: 'reviewer',
      description: 'Reviews code',
      platforms: { opencode: { mode: 'subagent', model: 'anthropic/claude-sonnet-5-5#high', temperature: 0.1 } },
    },
  };
  const [out] = RENDERERS.agent.opencode(unit, 'Body\n');
  assert.equal(out.path, path.posix.join('.opencode', 'agents', 'reviewer.md'));
  assert.match(out.content, /^mode: subagent$/m);
  assert.match(out.content, /^model: anthropic\/claude-sonnet-5-5#high$/m);
  assert.doesNotMatch(out.content, /temperature/);
});

const SKILL_UNIT = (description = 'Does things') => ({
  name: 'demo',
  kind: 'skill',
  manifest: {
    name: 'demo',
    description,
    platforms: { codex: {}, vibe: {} },
    interface: { display_name: 'Demo', short_description: 'Demo', default_prompt: 'Use $demo' },
  },
});

test('Vibe skill: only the SKILL.md Codex gets, byte for byte', () => {
  const unit = SKILL_UNIT();
  const vibe = RENDERERS.skill.vibe(unit, 'Body\n');
  const codex = RENDERERS.skill.codex(unit, 'Body\n').find((o) => o.path.endsWith('SKILL.md'));
  assert.equal(vibe.length, 1);
  assert.deepEqual(vibe[0], codex);
  assert.equal(vibe[0].path, path.posix.join('.agents', 'skills', 'demo', 'SKILL.md'));
});

test('smokeCheck enforces Vibe\'s 1024-character skill description limit', () => {
  const at = SKILL_UNIT('x'.repeat(1024));
  const [ok] = RENDERERS.skill.vibe(at, 'Body\n');
  smokeCheck(ok, 'vibe', at);
  const over = SKILL_UNIT('x'.repeat(1025));
  const [bad] = RENDERERS.skill.vibe(over, 'Body\n');
  assert.throws(() => smokeCheck(bad, 'vibe', over), /Skill demo: description exceeds Vibe's 1024-character limit \(1025\)/);
  smokeCheck(RENDERERS.skill.codex(over, 'Body\n')[0], 'codex', over);
});
