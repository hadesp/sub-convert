import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function buildWorker(write = true) {
    const result = await build({
        absWorkingDir: root,
        entryPoints: ['src/adapters/cloudflare.ts'],
        outfile: 'dist/worker/_worker.js',
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        write,
        metafile: true,
        external: ['cloudflare:*'],
        logLevel: 'warning'
    });
    const imports = Object.values(result.metafile.outputs).flatMap(output => output.imports);
    if (imports.some(item => item.external && !item.path.startsWith('cloudflare:'))) throw new Error('Worker bundle contains an unresolved external dependency');
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    await buildWorker();
    console.log('Built standalone dist/worker/_worker.js');
}
