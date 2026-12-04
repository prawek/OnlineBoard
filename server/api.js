import { MAX_REQUEST_BYTES } from '../static/js/limits.js';
import { IncompleteUploadError, parseMutation, validateMutationPart, ValidationError } from './validation.js';

const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });

function boardJson(board, extra = {}) {
    const bytes = Buffer.from(JSON.stringify(board));
    let offset = 0;
    const stream = new ReadableStream({
        pull(controller) {
            const end = Math.min(offset + 256 * 1024, bytes.length);
            controller.enqueue(bytes.subarray(offset, end));
            offset = end;
            if (offset === bytes.length) controller.close();
        },
    });
    return new Response(stream, { headers: { ...headers, ...extra } });
}

export function createHandler(repository) {
    return async request => {
        try {
            if (request.method === 'GET') {
                const knownEtag = request.headers.get('if-none-match');
                const cursor = request.headers.get('X-Board-Since');
                if (cursor && /^\d{1,10}$/.test(cursor) && Number(cursor) <= 2147483647) {
                    const recent = await repository.getChanges(Number(cursor));
                    const etag = `"board-${recent.revision}"`;
                    if (recent.revision === recent.fromRevision) {
                        return new Response(null, { status: 304, headers: { ...headers, ETag: etag } });
                    }
                    if (recent.changes) return json(recent, 200, { ETag: etag });
                }
                const board = await repository.get(knownEtag);
                const etag = `"board-${board.revision}"`;
                if (knownEtag === etag) return new Response(null, { status: 304, headers: { ...headers, ETag: etag } });
                return boardJson(board, { ETag: etag });
            }
            if (request.method !== 'PATCH') return json({ error: 'Метод не поддерживается.' }, 405, { Allow: 'GET, PATCH' });
            const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
            if (contentType !== 'application/json' && contentType !== 'application/octet-stream') {
                return json({ error: 'Ожидается Content-Type: application/json.' }, 415);
            }
            const bytes = Buffer.from(await request.arrayBuffer());
            if (bytes.length > MAX_REQUEST_BYTES) return json({ error: 'Запрос превышает допустимый размер.' }, 413);
            const acknowledge = request.headers.get('X-Board-Ack') === '1';
            const result = contentType === 'application/octet-stream'
                ? await repository.applyPart(validateMutationPart(request.headers, bytes), acknowledge)
                : await repository.apply(parseMutation(bytes), acknowledge);
            if (!result) return new Response(null, { status: 204, headers });
            return acknowledge ? json(result) : boardJson(result);
        } catch (error) {
            if (error instanceof ValidationError) return json({ error: error.message }, 400);
            if (error instanceof IncompleteUploadError) return json({ error: error.message }, 409);
            console.error('Board API failed:', error.code || error.name);
            return json({ error: 'База данных недоступна. Проверьте DATABASE_URL и миграцию.' }, 503);
        }
    };
}
