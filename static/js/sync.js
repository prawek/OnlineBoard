/** Durable ordered outbox. Server mutations are idempotent and merge object IDs. */
import { applyMutation, applyMutations, EMPTY_DOCUMENT, uid } from './document.js';
import { MAX_MUTATION_PARTS, MAX_REQUEST_BYTES, MUTATION_PART_BYTES } from './limits.js';
import { LocalCache } from './storage.js';

export class BoardSync {
    constructor({ onDocument, onStatus, onError }) {
        this.onDocument = onDocument;
        this.onStatus = onStatus;
        this.onError = onError;
        this.cache = new LocalCache(() => onError('Не удалось сохранить локальную копию. Экспортируйте доску в JSON.'));
        this.clientId = this.cache.clientId;
        this.document = { ...EMPTY_DOCUMENT };
        this.outbox = [];
        this.remote = null;
        this.sending = false;
        this.refreshing = false;
        this.started = false;
        this.blocked = false;
    }

    async start() {
        const cached = await this.cache.read();
        if (cached?.document?.schemaVersion === 1) {
            this.document = cached.document;
            this.outbox = Array.isArray(cached.outbox) ? cached.outbox : [];
            await this.onDocument(this.document);
        }
        await this.refresh();
        this.started = true;
        window.addEventListener('online', () => { this.refresh(); this.flush(); });
        window.addEventListener('offline', () => this.onStatus('offline'));
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) { this.refresh(); this.flush(); }
        });
        // Netlify Functions handle individual HTTP requests; pause polling in hidden tabs.
        this.poll = setInterval(() => {
            if (!document.hidden && navigator.onLine) { this.refresh(); this.flush(); }
        }, 1000);
        this.flush();
    }

    async request(options = {}) {
        const response = await fetch('/api/board', { ...options, signal: AbortSignal.timeout(45000) });
        if (response.status === 204 || response.status === 304) return null;
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            const error = new Error(body.error || `Ошибка сервера (${response.status}).`);
            error.permanent = response.status >= 400 && response.status < 500 && ![409, 429].includes(response.status);
            throw error;
        }
        return response.json();
    }

    async send(operation) {
        const body = new Blob([JSON.stringify(operation)]);
        if (body.size <= MAX_REQUEST_BYTES) {
            return this.request({ method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Board-Ack': '1' }, body });
        }

        const count = Math.ceil(body.size / MUTATION_PART_BYTES);
        if (count > MAX_MUTATION_PARTS) {
            throw Object.assign(new Error('Изменения доски превышают допустимый размер.'), { permanent: true });
        }
        let response;
        for (let index = 0; index < count; index++) {
            const offset = index * MUTATION_PART_BYTES;
            response = await this.request({
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/octet-stream',
                    'X-Board-Ack': '1',
                    'X-Board-Mutation': operation.mutationId,
                    'X-Board-Client': operation.clientId,
                    'X-Board-Part': String(index),
                    'X-Board-Parts': String(count),
                },
                body: body.slice(offset, offset + MUTATION_PART_BYTES),
            });
        }
        return response;
    }

    async pull() {
        const since = this.remote?.revision;
        const response = await this.request({ headers: since === undefined ? {}
            : { 'If-None-Match': `"board-${since}"`, 'X-Board-Since': String(since) } });
        if (!response || response.revision <= (this.remote?.revision ?? -1)) return false;
        if (response.schemaVersion === 1) this.remote = response;
        else {
            // A PATCH may have advanced the local revision while this GET was in flight.
            const changes = response.changes.slice(this.remote.revision - response.fromRevision);
            this.remote = { ...applyMutations(this.remote, changes), revision: response.revision };
        }
        return true;
    }

    async reconcile() {
        this.document = applyMutations(this.remote, this.outbox);
        this.cache.write(this.document, this.outbox);
        await this.onDocument(this.document);
    }

    async refresh() {
        if (this.refreshing) return;
        this.refreshing = true;
        try {
            if (await this.pull()) await this.reconcile();
            this.onStatus(this.blocked ? 'error' : this.outbox.length ? 'busy' : 'saved');
        } catch { this.onStatus('offline'); }
        finally { this.refreshing = false; }
    }

    enqueue(mutation) {
        const operation = { ...mutation, mutationId: uid(), clientId: this.clientId };
        const last = this.outbox.at(-1);
        if (last && !last.attempted && last !== this.inFlight) {
            // Intermediate typing and slider values do not need separate network writes.
            const upsert = new Map(last.upsert.map(object => [object.id, object]));
            const remove = new Set(last.remove);
            operation.remove.forEach(id => { upsert.delete(id); remove.add(id); });
            operation.upsert.forEach(object => { remove.delete(object.id); upsert.set(object.id, object); });
            Object.assign(last, { upsert: [...upsert.values()], remove: [...remove] },
                operation.title !== undefined ? { title: operation.title } : {});
        } else this.outbox.push(operation);
        this.document = applyMutation(this.document, operation);
        this.cache.write(this.document, this.outbox);
        // Removing an oversized object or undoing a rejected edit can repair the queue.
        this.blocked = false;
        this.onStatus(navigator.onLine ? 'busy' : 'offline');
        if (this.started && !this.sendTimer) {
            this.sendTimer = setTimeout(() => {
                this.sendTimer = null;
                this.flush();
            }, 100);
        }
    }

    async flush() {
        if (this.sending || this.blocked || !this.outbox.length || !navigator.onLine) return;
        this.sending = true;
        try {
            while (this.outbox.length) {
                const operation = this.outbox[0];
                this.inFlight = operation;
                // A lost response can hide a successful commit; retry payloads must stay immutable.
                operation.attempted = true;
                this.cache.write(this.document, this.outbox);
                const result = await this.send(operation);
                if (!Number.isInteger(result?.revision)) throw new Error('Сервер не подтвердил сохранение.');
                const known = this.remote?.revision ?? -1;
                if (result.revision > known) {
                    if (result.schemaVersion === 1) this.remote = result;
                    else if (this.remote && result.revision === known + 1) {
                        this.remote = { ...applyMutation(this.remote, operation), revision: result.revision };
                    } else await this.pull();
                }
                if (!this.remote || this.remote.revision < result.revision) {
                    throw new Error('Не удалось получить подтверждённую версию доски.');
                }
                this.outbox.shift();
                await this.reconcile();
            }
            this.onStatus('saved');
        } catch (error) {
            this.onStatus(error.permanent ? 'error' : 'offline');
            if (error.permanent) {
                this.blocked = true;
                if (this.inFlight) this.inFlight.attempted = false;
                this.cache.write(this.document, this.outbox);
                this.onError(`${error.message} Изменения сохранены локально; экспортируйте доску в JSON.`);
            }
        } finally { this.sending = false; this.inFlight = null; }
    }
}
