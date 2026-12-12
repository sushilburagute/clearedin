import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  practiceSource,
  prepare,
  renderPacket,
} from '../tests/evaluation/reader-packets.mjs';

const usage = `node scripts/annotate.mjs prepare <source.json|--practice> <new-directory>
node scripts/annotate.mjs compare <source.json> <reader-a.json> <reader-b.json> <disagreements.html>
node scripts/annotate.mjs freeze <source.json> <reader-a.json> <reader-b.json> <review.json> [adjudicator.json]`;
const read = async (file) => JSON.parse(await readFile(file, 'utf8'));
const json = (data) => JSON.stringify(data, null, 2) + '\n';
const save = (file, content) =>
  writeFile(file, content, { flag: 'wx', mode: 0o600 });

async function main([action, source, ...args]) {
  if (action === 'prepare' && args.length === 1) {
    const [directory] = args;
    const practice = source === '--practice';
    const input = practice
      ? json(await practiceSource())
      : await readFile(source, 'utf8');
    const { readers } = prepare(input);
    await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
    await mkdir(directory, { mode: 0o700 });
    if (practice) await save(join(directory, 'source.json'), input);
    for (const { publicData } of readers)
      await save(
        join(directory, publicData.role + '.html'),
        await renderPacket(publicData),
      );
    console.log(
      `Prepared two separate ${readers[0].publicData.provenance} packets with ${readers[0].publicData.items.length} examples each. Human labels are pending.`,
    );
    return;
  }
  if (
    (action === 'compare' && args.length === 3) ||
    (action === 'freeze' && [3, 4].includes(args.length))
  ) {
    const [a, b, output, resolutions] = args;
    const { conflicts, freeze } = prepare(
      await readFile(source, 'utf8'),
    ).compare(await read(a), await read(b));
    if (action === 'compare') {
      if (!conflicts) {
        console.log('All ratings agree. Freeze without an adjudicator file.');
        return;
      }
      await save(output, await renderPacket(conflicts));
      console.log(
        `Review ${conflicts.items.length} disagreements before freezing.`,
      );
      return;
    }
    if (conflicts && !resolutions)
      throw new Error(
        'Run compare and provide the completed adjudicator file.',
      );
    await save(
      output,
      json(freeze(resolutions ? await read(resolutions) : undefined)),
    );
    console.log(
      'Wrote a text-free version 3 review. Run evaluate.mjs --preflight to check sample counts.',
    );
    return;
  }
  console.error(usage);
  process.exitCode = 2;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // Do not log filenames, snippets from JSON.parse or any private input.
  console.error(
    error instanceof SyntaxError
      ? 'Invalid JSON.'
      : error.code === 'EEXIST'
        ? 'Choose a fresh output path. Existing work was preserved.'
        : error.code || error instanceof TypeError
          ? 'Check input files, structure and output directory.'
          : error.message,
  );
  process.exitCode = 1;
}
