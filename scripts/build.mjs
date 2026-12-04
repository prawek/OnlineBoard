import { mkdir, cp, copyFile, rm } from 'node:fs/promises';

const onreza = process.argv.includes('--onreza');
const output = onreza ? 'dist-onreza/dist' : 'dist';

if (onreza) {
    await rm(new URL('../dist-onreza/', import.meta.url), { recursive: true, force: true });
    await mkdir('dist-onreza/.onreza', { recursive: true });
    await mkdir('dist-onreza/scripts', { recursive: true });
    await mkdir('dist-onreza/static/js', { recursive: true });
    await copyFile('onreza/manifest.json', 'dist-onreza/.onreza/manifest.json');
    await copyFile('package.json', 'dist-onreza/package.json');
    await copyFile('package-lock.json', 'dist-onreza/package-lock.json');
    await copyFile('scripts/start.mjs', 'dist-onreza/scripts/start.mjs');
    await copyFile('static/js/document.js', 'dist-onreza/static/js/document.js');
    await copyFile('static/js/limits.js', 'dist-onreza/static/js/limits.js');
    await cp('server', 'dist-onreza/server', { recursive: true });
}

await mkdir(output, { recursive: true });
await copyFile('index.html', `${output}/index.html`);
await cp('static', `${output}/static`, { recursive: true });

const pdfjs = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const pdfOutput = `${output}/static/vendor/pdfjs`;
await mkdir(pdfOutput, { recursive: true });
for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
    await copyFile(new URL(`legacy/build/${file}`, pdfjs), `${pdfOutput}/${file}`);
}
for (const asset of ['cmaps', 'iccs', 'standard_fonts', 'wasm', 'LICENSE']) {
    await cp(new URL(asset, pdfjs), `${pdfOutput}/${asset}`, { recursive: true });
}
console.log(`Static site built in ${output}/`);
