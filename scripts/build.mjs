import { build } from 'esbuild';

// Dependencies are bundled in, so server-files/ needs no node_modules of its own.
const common = { bundle: true, legalComments: 'none', logLevel: 'info' };

await Promise.all([
  build({
    ...common,
    entryPoints: ['src/server/index.ts'],
    outfile: 'server-files/packages/core/index.js',
    platform: 'node',
    format: 'cjs',
    // Must match tsconfig.base.json: the Node embedded in RAGE MP 1.1.
    target: 'node14',
  }),
  build({
    ...common,
    entryPoints: ['src/server/modules/auth/bcrypt.worker.ts'],
    // Loaded by path from index.js, so it must sit in the same folder.
    outfile: 'server-files/packages/core/bcrypt-worker.js',
    platform: 'node',
    format: 'cjs',
    target: 'node14',
  }),
  build({
    ...common,
    entryPoints: ['src/client/index.ts'],
    // RAGE MP loads exactly client_packages/index.js on the player's machine.
    outfile: 'server-files/client_packages/index.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
  }),
]);
