import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MAX_REQUEST_BYTES } from '../static/js/limits.js';
import handler from './board-handler.js';

const root = resolve(fileURLToPath(new URL('../dist/', import.meta.url)));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
    '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
    try {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname === '/api/board' || url.pathname === '/.netlify/functions/board') {
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
                size += chunk.length;
                if (size > MAX_REQUEST_BYTES) { res.writeHead(413); res.end(); return; }
                chunks.push(chunk);
            }
            const request = new Request(url, { method: req.method, headers: req.headers,
                ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}) });
            const response = await handler(request);
            res.writeHead(response.status, Object.fromEntries(response.headers));
            if (response.body) await pipeline(Readable.fromWeb(response.body), res);
            else res.end();
            return;
        }
        const file = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
        const body = await readFile(file);
        res.writeHead(200, {
            'Content-Type': mime[extname(file)] || 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
        });
        res.end(body);
    } catch {
        if (!res.headersSent) { res.writeHead(404); res.end('Not found'); }
    }
});

export function startServer(host) {
    server.listen(Number(process.env.PORT || 5000), host, () => {
        console.log(`OnlineBoard listening on http://${host}:${server.address().port}`);
    });
}
