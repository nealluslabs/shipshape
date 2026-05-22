import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const webRoot = resolve(__dirname, '..');

// Resolve vite's actual JS entrypoint via Node's module resolver.
// This follows pnpm symlinks correctly on all platforms, avoiding
// the platform-specific shell wrappers in node_modules/.bin/.
const require = createRequire(import.meta.url);
const viteBin = require.resolve('vite/bin/vite.js', { paths: [webRoot] });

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
