import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const apiRoot = resolve(__dirname, '..');

const schemaSrc = resolve(apiRoot, 'src/db/schema.sql');
const schemaDest = resolve(apiRoot, 'dist/db/schema.sql');
const migrationsSrc = resolve(apiRoot, 'src/db/migrations');
const migrationsDest = resolve(apiRoot, 'dist/db/migrations');

mkdirSync(dirname(schemaDest), { recursive: true });
copyFileSync(schemaSrc, schemaDest);
cpSync(migrationsSrc, migrationsDest, { recursive: true });
