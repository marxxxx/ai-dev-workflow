import test from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { linkLanguageServers, prepareHome } from './prepare-home.mjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'serena-home-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ls = path.join(root, 'ls');
  mkdirSync(path.join(ls, 'CSharpLanguageServer', 'roslyn.1.0'), { recursive: true });
  mkdirSync(path.join(ls, 'TypeScriptLanguageServer', 'ts-lsp'), { recursive: true });
  const configFile = path.join(root, 'serena_config.yml');
  writeFileSync(configFile, 'agent_interface: tools\n');
  return { root, ls, configFile, serenaHome: path.join(root, 'home', 'serena') };
}

test('links each provisioned package below the static class directory', t => {
  const { ls, serenaHome } = fixture(t);
  linkLanguageServers(ls, serenaHome);
  const link = path.join(serenaHome, 'language_servers', 'static', 'CSharpLanguageServer', 'roslyn.1.0');
  assert.equal(readlinkSync(link), path.join(ls, 'CSharpLanguageServer', 'roslyn.1.0'));
});

test('is idempotent, keeps a real directory Serena downloaded and drops a dangling link of an older package', t => {
  const { ls, serenaHome } = fixture(t);
  const classDir = path.join(serenaHome, 'language_servers', 'static', 'TypeScriptLanguageServer');
  mkdirSync(path.join(classDir, 'ts-lsp'), { recursive: true });
  symlinkSync(path.join(ls, 'TypeScriptLanguageServer', 'old'), path.join(classDir, 'old'), 'dir');
  linkLanguageServers(ls, serenaHome);
  linkLanguageServers(ls, serenaHome);
  assert.equal(lstatSync(path.join(classDir, 'ts-lsp')).isDirectory(), true);
  assert.throws(() => lstatSync(path.join(classDir, 'old')), { code: 'ENOENT' });
});

test('does nothing when no language server is provisioned', t => {
  const { root, serenaHome } = fixture(t);
  linkLanguageServers(path.join(root, 'missing'), serenaHome);
  assert.throws(() => lstatSync(serenaHome), { code: 'ENOENT' });
});

test('copies the managed config and links the language servers', t => {
  const { ls, configFile, serenaHome } = fixture(t);
  prepareHome({ serenaHome, configFile, languageServers: ls });
  assert.equal(readFileSync(path.join(serenaHome, 'serena_config.yml'), 'utf8'), 'agent_interface: tools\n');
  assert.ok(lstatSync(path.join(serenaHome, 'language_servers', 'static', 'CSharpLanguageServer', 'roslyn.1.0')).isSymbolicLink());
});

test('fails when the managed config is missing', t => {
  const { root, ls, serenaHome } = fixture(t);
  assert.throws(() => prepareHome({ serenaHome, configFile: path.join(root, 'none.yml'), languageServers: ls }), /missing/);
});
