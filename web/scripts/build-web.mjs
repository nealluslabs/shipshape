import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const webRoot = resolve(__dirname, '..');

// Resolve vite's package.json (always accessible regardless of exports field),
// then build the bin path from it — bypasses ERR_PACKAGE_PATH_NOT_EXPORTED.
const require = createRequire(import.meta.url);
const vitePkgPath = require.resolve('vite/package.json', { paths: [webRoot] });
const vitePkg = JSON.parse(readFileSync(vitePkgPath, 'utf8'));
const viteBin = resolve(dirname(vitePkgPath), vitePkg.bin.vite);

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
