import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDatabase } from './test-database.mjs';
import { createHandler } from '../server/api.js';
import { MAX_DOCUMENT_OBJECTS, MUTATION_PART_BYTES } from '../static/js/limits.js';
import { readFile } from 'node:fs/promises';

const object = id => ({ id, type: 'textbox', text: 'Текст', left: 20, top: 10 });
const mutation = (id, values = {}) => ({ clientId: 'test', mutationId: id, upsert: [], remove: [], ...values });

test('API persistence, concurrent object merging, retries, rollback and validation', async () => {
    const { db, pool, repository } = await testDatabase();
    try {
        const handler = createHandler(repository);
        const request = (method = 'GET', data, headers = {}) => handler(new Request('http://localhost/api/board', {
            method, headers: { 'Content-Type': 'application/json', ...headers },
            ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        }));
        assert.equal((await request()).status, 200);
        await Promise.all(Array.from({ length: 4 }, (_, i) => repository.apply(mutation(`add-${i}`, { upsert: [object(`${i}`)] }))));
        assert.equal((await repository.get()).objects.length, 4);
        assert.equal((await repository.get()).revision, 4);
        await repository.apply(mutation('delete', { remove: ['0'] }));
        await repository.apply(mutation('add-0', { upsert: [object('0')] }));
        assert.equal((await repository.get()).objects.length, 3);
        assert.equal((await repository.get()).revision, 5);
        await db.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
        assert.equal((await new (repository.constructor)(pool).get()).revision, 5);
        const response = await request();
        assert.equal((await request('GET', undefined, { 'If-None-Match': response.headers.get('etag') })).status, 304);
        const ackHeaders = { 'X-Board-Ack': '1' };
        const change = mutation('rename', { title: 'Переименованная доска' });
        assert.deepEqual(await (await request('PATCH', change, ackHeaders)).json(), { revision: 6 });
        assert.deepEqual(await (await request('GET', undefined, { 'X-Board-Since': '5' })).json(), {
            fromRevision: 5, revision: 6, changes: [{ upsert: [], remove: [], title: change.title }],
        });
        assert.equal((await request('GET', undefined, { 'X-Board-Since': '6' })).status, 304);
        for (const invalid of [null, [], {}, mutation('bad', { upsert: null }), mutation('bad', { remove: null }),
            mutation('bad', { upsert: [object('x'), object('x')] }),
            mutation('bad', { upsert: [{ id: 'x', type: 'image', src: 'https://evil.invalid/a.png' }] }),
            mutation('bad', { upsert: [{ ...object('x'), left: true }] }),
            mutation('bad', { upsert: [object('x')], remove: ['x'] }),
            mutation('bad', { title: '' }), mutation('bad', { upsert: [JSON.parse('{"id":"x","type":"rect","__proto__":{}}')] })]) {
            assert.equal((await request('PATCH', invalid)).status, 400);
        }
        assert.equal((await handler(new Request('http://localhost/api/board', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{' }))).status, 400);
        assert.equal((await request('POST', {})).status, 405);
        assert.equal((await request('PATCH', mutation('large', { padding: 'x'.repeat(5 * 1024 * 1024) }))).status, 413);
        const ids = Array.from({ length: MAX_DOCUMENT_OBJECTS - 3 }, (_, i) => `old-${i}`);
        assert.equal((await request('PATCH', mutation('many', { upsert: ids.map(object) }))).status, 200);
        assert.equal((await request('PATCH', mutation('one-more', { upsert: [object('extra')] }))).status, 400);
        const many = (prefix, count) => Array.from({ length: count }, (_, i) =>
            ({ ...object(`${prefix}${i}`), text: 'я'.repeat(47_500) }));
        const replacement = mutation('replace', { remove: ['1', '2', '3', ...ids], upsert: many('big-', 173) });
        const bytes = Buffer.from(JSON.stringify(replacement));
        const parts = Math.ceil(bytes.length / MUTATION_PART_BYTES);
        const sendPart = index => handler(new Request('http://localhost/api/board', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/octet-stream', 'X-Board-Mutation': replacement.mutationId,
                'X-Board-Client': replacement.clientId, 'X-Board-Part': String(index), 'X-Board-Parts': String(parts) },
            body: bytes.subarray(index * MUTATION_PART_BYTES, (index + 1) * MUTATION_PART_BYTES),
        }));
        assert.equal((await sendPart(parts - 1)).status, 409);
        for (let index = 0; index < parts - 1; index++) assert.equal((await sendPart(index)).status, 204);
        assert.equal((await repository.get()).objects.length, MAX_DOCUMENT_OBJECTS);
        const saved = await sendPart(parts - 1);
        assert.equal(saved.status, 200);
        const board = await saved.json();
        assert.deepEqual(board.objects, replacement.upsert);
        assert.equal(board.revision, 8);
        const retry = await sendPart(parts - 1);
        assert.equal(retry.status, 200);
        await retry.body.cancel();
        assert.equal((await request('GET', undefined, { 'If-None-Match': '"board-8"' })).status, 304);
        assert.deepEqual((await (await request('GET', undefined, { 'X-Board-Since': '7' })).json()).objects, replacement.upsert);
        assert.deepEqual(await (await request('PATCH', change, ackHeaders)).json(), { revision: 6 });

        // A valid mutation can still make the merged board exceed its limit.
        await assert.rejects(repository.apply(mutation('too-big', { upsert: many('extra-', 4) })), /16 МБ/);
        assert.equal((await repository.get('"board-8"')).revision, 8);
        assert.equal((await repository.apply(mutation('too-big', { remove: ['big-0'] }))).revision, 9);
    } finally { await db.close(); }
});

test('database failures return retryable errors without exposing credentials', async () => {
    const handler = createHandler({ get() { throw new Error('secret connection string'); } });
    const response = await handler(new Request('http://localhost/api/board'));
    assert.equal(response.status, 503);
    assert.ok(!(await response.text()).includes('secret'));
});
