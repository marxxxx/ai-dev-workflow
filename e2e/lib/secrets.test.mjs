import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { claudeToken, openCodeExport, scanForSecrets, redactSecrets, redactStrings, scrubSecretsInTree, removeOpenCodeDbCredentials, secretLeaves } from './secrets.mjs';

test('scanForSecrets finds leaked values', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  try {
    mkdirSync(path.join(dir, 'e'));
    writeFileSync(path.join(dir, 'e/a.txt'), 'clean');
    writeFileSync(path.join(dir, 'e/b.txt'), 'oops tok-123');
    assert.deepEqual(scanForSecrets(dir, ['tok-123']), [path.join(dir, 'e/b.txt')]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('redactSecrets replaces every occurrence of each value and ignores empty values', () => {
  assert.equal(redactSecrets('a SECRET b SECRET c tok-2', ['SECRET', '', 'tok-2']), 'a *** b *** c ***');
  assert.equal(redactSecrets('nothing here', []), 'nothing here');
  assert.equal(redactSecrets('abc-long abc', ['abc', 'abc-long']), '*** ***');
});

test('redactSecrets also replaces a value as JSON escapes it', () => {
  assert.equal(redactSecrets('{"t":"a\\"b\\\\"} a"b\\', ['a"b\\']), '{"t":"***"} ***');
});

test('redactStrings redacts every string value and leaves keys, numbers and null alone', () => {
  const redact = (text) => redactSecrets(text, ['5', 'key']);
  assert.deepEqual(redactStrings({ key: 'a 5', n: 5, list: ['5', null, { deep: 'key' }], none: undefined }, redact),
    { key: 'a ***', n: 5, list: ['***', null, { deep: '***' }], none: undefined });
});

test('scrubSecretsInTree redacts text files, never rewrites binary/db files, honors skip', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scrub-'));
  const secret = 'sk-very-secret-value';
  writeFileSync(path.join(dir, 'a.log'), `token ${secret} end`);
  writeFileSync(path.join(dir, 'clean.log'), 'nothing');
  const bin = Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(secret), Buffer.from([255, 254])]);
  writeFileSync(path.join(dir, 'blob.bin'), bin);
  const db = Buffer.from(`SQLite ${secret}`);
  for (const n of ['opencode.db', 'opencode.db-wal', 'opencode.db-shm']) writeFileSync(path.join(dir, n), db);
  mkdirSync(path.join(dir, '.secrets'));
  writeFileSync(path.join(dir, '.secrets', 'x.json'), secret);
  const r = scrubSecretsInTree(dir, [secret], { skip: (f) => f.split(path.sep).includes('.secrets') });
  assert.deepEqual(r.redacted, [path.join(dir, 'a.log')]);
  assert.deepEqual(r.skippedWithSecret.sort(), ['blob.bin', 'opencode.db', 'opencode.db-shm', 'opencode.db-wal'].map((n) => path.join(dir, n)).sort());
  assert.equal(readFileSync(path.join(dir, 'a.log'), 'utf8'), 'token *** end');
  assert.deepEqual(readFileSync(path.join(dir, 'blob.bin')), bin);
  assert.deepEqual(readFileSync(path.join(dir, 'opencode.db')), db);
  assert.equal(readFileSync(path.join(dir, '.secrets', 'x.json'), 'utf8'), secret);
  rmSync(dir, { recursive: true, force: true });
});

test('removeOpenCodeDbCredentials empties the credential tables of every opencode.db and keeps the sessions', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oc-'));
  const file = path.join(dir, 'opencode-1/demo-todo__x/agent/opencode/xdg-data/opencode/opencode.db');
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`create table credential (id text, value text); insert into credential values ('c1', '{"key":"mk-7"}');
    create table account (id text, access_token text); insert into account values ('a1', 'at-9');
    create table session_message (id text, data text); insert into session_message values ('m1', '{}');`);
  db.close();
  const plain = path.join(dir, 'other.db');
  new DatabaseSync(plain).close();
  assert.deepEqual(removeOpenCodeDbCredentials(dir), [file]);
  assert.equal(readFileSync(file).includes('mk-7'), false, 'vacuumed: no deleted value left in the file');
  assert.equal(readFileSync(file).includes('at-9'), false);
  const after = new DatabaseSync(file);
  assert.equal(after.prepare('select count(*) n from credential').get().n, 0);
  assert.equal(after.prepare('select count(*) n from session_message').get().n, 1);
  after.close();
  rmSync(dir, { recursive: true, force: true });
});

test('removeOpenCodeDbCredentials scrubs every other opencode.db when one fails, then throws naming it', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'oc-'));
  const bad = path.join(dir, 'a/opencode.db');
  const good = path.join(dir, 'b/opencode.db');
  mkdirSync(path.dirname(bad), { recursive: true });
  mkdirSync(path.dirname(good), { recursive: true });
  writeFileSync(bad, 'not a database, but long enough to fail the sqlite header check');
  const db = new DatabaseSync(good);
  db.exec(`create table credential (id text, value text); insert into credential values ('c1', '{"key":"mk-7"}');`);
  db.close();
  assert.throws(() => removeOpenCodeDbCredentials(dir), (e) => e.message.includes(bad) && !e.message.includes(good));
  assert.equal(readFileSync(good).includes('mk-7'), false);
  rmSync(dir, { recursive: true, force: true });
});

test('secretLeaves of an `opencode auth export` file skips ids and labels', () => {
  const exported = [{ id: 'cred_1', integrationID: 'mistral', label: 'API key', active: true, value: { type: 'key', key: 'mk-7' } }];
  assert.deepEqual(secretLeaves(exported), ['mk-7']);
});

test('secretLeaves takes every token of a login file, but no type, account id or refresh time', () => {
  assert.deepEqual(secretLeaves({ auth_mode: 'chatgpt', last_refresh: '2026-10-10T10:00:00Z', tokens: { access_token: 'cx-9', account_id: 'acct-123' } }), ['cx-9']);
  const oauth = { type: 'oauth', methodID: 'oauth', access: 'acc-token-111', refresh: 'ref-token-222', expires: 1790000000000 };
  assert.deepEqual(secretLeaves([{ id: 'cred_2', integrationID: 'anthropic', label: 'OAuth', active: true, value: oauth }]), ['acc-token-111', 'ref-token-222']);
});

test('claudeToken strips export and quotes from the env-file line, and falls back to the environment', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adw-e2e-'));
  try {
    const config = { root: dir, auth: { claudeEnvFile: '.env' } };
    const env = { CLAUDE_CODE_OAUTH_TOKEN: 'tok-env' };
    assert.equal(claudeToken(config, env), 'tok-env', 'no file');
    for (const line of ['export CLAUDE_CODE_OAUTH_TOKEN="tok-q"', "CLAUDE_CODE_OAUTH_TOKEN='tok-q'", 'export CLAUDE_CODE_OAUTH_TOKEN=tok-q']) {
      writeFileSync(path.join(dir, '.env'), `${line}\n`);
      assert.equal(claudeToken(config, env), 'tok-q', line);
    }
    writeFileSync(path.join(dir, '.env'), 'OTHER=1\n');
    assert.equal(claudeToken(config, env), 'tok-env', 'a file without the key');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('openCodeExport rejects an OpenCode 1 auth.json, naming the command', () => {
  assert.throws(() => openCodeExport('{"openrouter":{"type":"api","key":"k"}}', 'oc.json'), /not an `opencode auth export`.*\(umask 077; opencode auth export > oc\.json\)/);
});

test('openCodeExport rejects an empty export and names the source and the command', () => {
  assert.throws(() => openCodeExport('[]', 'oc.json'), /oc\.json has no logins.*\(umask 077; opencode auth export > oc\.json\)/);
  assert.equal(openCodeExport('[{"id":"c"}]', 'oc.json').length, 1);
});
