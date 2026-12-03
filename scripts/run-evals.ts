import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';

const REPO = dirname(import.meta.dirname);
const NODE_DIR = dirname(dirname(realpathSync(process.execPath)));

const argv = process.argv.slice(2);
let model = 'haiku';
const passthrough: string[] = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--model') {
    model = argv[i + 1];
    i++;
  } else {
    passthrough.push(argv[i]);
  }
}

process.stderr.write('Note: this spends model usage (the agent under test plus the judge).\n');

const result = spawnSync(
  'claude',
  [
    'plugin',
    'eval',
    REPO,
    '--no-publish',
    '--scaffold',
    '--trust-plugin',
    '--allow-tools',
    'Bash',
    `Read(//${NODE_DIR.slice(1)}/**)`,
    `Read(//${REPO.slice(1)}/**)`,
    '--model',
    model,
    ...passthrough,
  ],
  { stdio: 'inherit' },
);

process.exit(result.status ?? 1);
