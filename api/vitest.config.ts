import { defineConfig } from 'vitest/config'
import { config } from 'dotenv'
import { existsSync } from 'fs'
import { resolve } from 'path'

// Load .env.test if present so DATABASE_URL points at the test database
// BEFORE any test file imports db/client.ts (which initialises the pool
// lazily from process.env at module load).
//
// If .env.test is not present, fall back to .env.local and rewrite the
// known dev database name (ship_shipshape) to its test counterpart
// (ship_shipshape_test). Conservative substitution — any other database
// name is left alone so the guard in src/test/setup.ts will reject it.
// This catches accidental "tests against production" misconfiguration
// instead of silently making it look safe.
const envTestPath = resolve(__dirname, '.env.test')
if (existsSync(envTestPath)) {
  config({ path: envTestPath })
} else {
  config({ path: resolve(__dirname, '.env.local') })
  if (process.env.DATABASE_URL) {
    process.env.DATABASE_URL = process.env.DATABASE_URL.replace(
      /\/ship_shipshape(\?|$)/,
      '/ship_shipshape_test$1'
    )
  }
}

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
    // Run test files sequentially to prevent database conflicts
    // Tests within each file can still run in parallel
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      exclude: ['node_modules', 'dist', 'src/test/**'],
    },
  },
})
