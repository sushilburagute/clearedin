import assert from 'node:assert/strict';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const requiredGates = [
  'platform',
  'credentials',
  'providers',
  'runtime',
  'quality',
  'accessibility',
  'privacy',
  'build',
  'stores',
  'website',
  'operations',
];
const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

export async function checkLedger(ledger, root) {
  assert.equal(ledger.schemaVersion, 1, 'Unknown release ledger version');
  assert(Array.isArray(ledger.gates), 'Expected a list of release gates');
  const ids = new Set();
  const unresolved = [];
  const repository = await realpath(root);
  for (const gate of ledger.gates) {
    assert(
      hasText(gate.id) && !ids.has(gate.id),
      'Missing or duplicate gate ID',
    );
    ids.add(gate.id);
    assert(
      ['passed', 'failed', 'pending', 'not_applicable'].includes(gate.status),
      `Unknown status for ${gate.id}`,
    );
    assert(
      hasText(gate.ownerRole) && hasText(gate.reason),
      `${gate.id} requires an accountable role and reason`,
    );
    assert(
      Array.isArray(gate.evidence),
      `${gate.id} requires an evidence list`,
    );
    if (gate.status === 'pending' || gate.status === 'failed') {
      unresolved.push(gate);
    } else {
      assert(
        hasText(gate.ownerName) && gate.evidence.length > 0,
        `${gate.id} requires named acceptance and evidence`,
      );
    }
    for (const file of gate.evidence) {
      assert(
        hasText(file) && !path.isAbsolute(file),
        'Expected a repository-relative evidence file',
      );
      const resolved = await realpath(path.resolve(repository, file));
      const relative = path.relative(repository, resolved);
      assert(
        relative !== '..' &&
          !relative.startsWith('..' + path.sep) &&
          !path.isAbsolute(relative),
        `Evidence outside repository: ${file}`,
      );
      assert(
        (await stat(resolved)).isFile(),
        `Expected an evidence file: ${file}`,
      );
    }
  }
  for (const id of requiredGates)
    assert(ids.has(id), `Missing required release gate: ${id}`);
  return unresolved;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const validateOnly = args.length === 1 && args[0] === '--validate-only';
  assert(
    args.length === 0 || validateOnly,
    'Usage: check-release.mjs [--validate-only]',
  );
  const ledger = JSON.parse(await readFile('docs/release/gates.json', 'utf8'));
  const unresolved = await checkLedger(ledger, process.cwd());
  for (const gate of unresolved)
    console.log(`${gate.id}: ${gate.status} — ${gate.reason}`);
  console.log(`${unresolved.length} unresolved release gates.`);
  process.exitCode = !validateOnly && unresolved.length ? 2 : 0;
}
