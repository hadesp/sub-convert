import { defineConfig } from 'tsdown';

// Worker bundles use scripts/build-worker.mjs and fail on unresolved dependencies.
// Node/Docker builds keep node_modules external; node:sqlite is supplied by Node 22.
export default defineConfig({
    name: 'node',
    entry: { server: 'src/adapters/node.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'node22',
    outDir: 'dist/node',
    clean: true,
    dts: false,
    sourcemap: false,
    minify: false,
    deps: { skipNodeModulesBundle: true }
});
