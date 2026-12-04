import { mkdir, cp, copyFile, rm } from 'node:fs/promises';

const onreza = process.argv.includes('--onreza');
const output = onreza ? 'dist-onreza/runtime/dist' : 'dist';

if (onreza) {
    await rm(new URL('../dist-onreza/', import.meta.url), { recursive: true, force: true });
    await mkdir('dist-onreza/.onreza', { recursive: true });
    await mkdir('dist-onreza/runtime/scripts', { recursive: true });
    await mkdir('dist-onreza/runtime/static/js', { recursive: true });
    await copyFile('onreza/manifest.json', 'dist-onreza/.onreza/manifest.json');
    await copyFile('package.json', 'dist-onreza/runtime/package.json');
    await copyFile('package-lock.json', 'dist-onreza/runtime/package-lock.json');
    await copyFile('scripts/start.mjs', 'dist-onreza/runtime/scripts/start.mjs');
    await copyFile('static/js/document.js', 'dist-onreza/runtime/static/js/document.js');
    await copyFile('static/js/limits.js', 'dist-onreza/runtime/static/js/limits.js');
    await cp('server', 'dist-onreza/runtime/server', { recursive: true });
}

await mkdir(output, { recursive: true });
await copyFile('index.html', `${output}/index.html`);
await cp('static', `${output}/static`, { recursive: true });
console.log(`Static site built in ${output}/`);
