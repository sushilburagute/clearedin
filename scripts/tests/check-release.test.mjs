import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { checkLedger } from '../check-release.mjs';

const ledger = JSON.parse(await readFile('docs/release/gates.json', 'utf8'));
const root = process.cwd();
const approved = () => ({
  ...ledger,
  gates: ledger.gates.map((gate) => ({
    ...gate,
    status: 'passed',
    ownerName: 'Test reviewer',
  })),
});

test('release check requires the full set of launch decisions', async () => {
  const record = approved();
  assert.deepEqual(await checkLedger(record, root), []);
  record.gates.pop();
  await assert.rejects(
    checkLedger(record, root),
    /Missing required release gate/,
  );
});

test('a waiver requires the same accountability as a pass', async () => {
  const record = approved();
  Object.assign(record.gates[0], { status: 'not_applicable', ownerName: '  ' });
  await assert.rejects(checkLedger(record, root), /named acceptance/);
  Object.assign(record.gates[0], { ownerName: 'Test reviewer', evidence: [] });
  await assert.rejects(checkLedger(record, root), /named acceptance/);
  record.gates[0].evidence = ['docs/release'];
  await assert.rejects(checkLedger(record, root), /Expected an evidence file/);
});

test('pending and failed decisions keep release blocked', async () => {
  const record = approved();
  record.gates[0].status = 'failed';
  record.gates[1].status = 'pending';
  assert.deepEqual(await checkLedger(record, root), record.gates.slice(0, 2));
});
