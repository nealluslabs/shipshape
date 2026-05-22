import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const webRoot = resolve(__dirname, '..');
const viteBin = resolve(webRoot, '../node_modules/vite/bin/vite.js');

const result = spawnSync(
  process.execPath,
  [viteBin, 'build'],
  {
    cwd: webRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_API_URL: process.env.VITE_API_URL ?? '',
    },
  }
);

process.exit(result.status ?? 1);
