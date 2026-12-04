import { IncompleteUploadError, parseMutation, serializeBoardObjects, ValidationError } from './validation.js';

const CHANGE_HISTORY_LIMIT = 40;
const MAX_CHANGE_BYTES = 4 * 1024 * 1024;

export function document(row) {
    return { schemaVersion: 1, title: row.title, objects: row.objects,
        revision: row.revision, updatedAt: new Date(row.updated_at).toISOString() };
}

export class BoardRepository {
    constructor(pool) { this.pool = pool; }
    async get(knownEtag = null) {
        const { rows } = await this.pool.query(`SELECT title, revision, updated_at,
            CASE WHEN $1 = format('"board-%s"', revision) THEN NULL ELSE objects END AS objects
            FROM board WHERE id=1`, [knownEtag]);
        if (!rows[0]) throw new Error('Run npm run db:migrate first');
        return document(rows[0]);
    }

    async getChanges(since) {
        const { rows: [result] } = await this.pool.query(`
            SELECT revision, CASE WHEN revision = $1 THEN '[]'::jsonb
                WHEN revision - $1 = recent.count AND recent.bytes <= $2 THEN (
                    SELECT jsonb_agg(mutation ORDER BY revision)
                    FROM board_changes WHERE revision > $1 AND revision <= board.revision
                ) END AS changes
            FROM board
            CROSS JOIN LATERAL (
                SELECT count(*) AS count, sum(bytes) AS bytes
                FROM board_changes WHERE revision > $1 AND revision <= board.revision
            ) AS recent WHERE id=1`, [since, MAX_CHANGE_BYTES]);
        if (!result) throw new Error('Run npm run db:migrate first');
        return { ...result, fromRevision: since };
    }

    apply(mutation, acknowledge = false) {
        return this.write(mutation, () => mutation, { acknowledge });
    }

    applyPart(part, acknowledge = false) {
        const { mutationId, clientId, index, count, bytes } = part;
        const key = [mutationId, clientId];
        const complete = index === count - 1;
        return this.write(part, async client => {
            if (index === 0) {
                await client.query("DELETE FROM mutation_parts WHERE uploaded_at < now() - interval '1 day'");
                await client.query('DELETE FROM mutation_parts WHERE mutation_id=$1 AND client_id=$2', key);
            }
            await client.query(`INSERT INTO mutation_parts (mutation_id, client_id, part_index, data)
                VALUES ($1, $2, $3, $4) ON CONFLICT (mutation_id, client_id, part_index) DO NOTHING`,
                [...key, index, bytes]);
            if (!complete) return;

            const { rows: parts } = await client.query(`SELECT part_index, data FROM mutation_parts
                WHERE mutation_id=$1 AND client_id=$2 ORDER BY part_index`, key);
            if (parts.length !== count || parts.some((row, i) => row.part_index !== i)) {
                throw new IncompleteUploadError('Получены не все части изменения. Загрузка повторится автоматически.');
            }
            const mutation = parseMutation(Buffer.concat(parts.map(row => row.data)));
            if (mutation.mutationId !== mutationId || mutation.clientId !== clientId) {
                throw new ValidationError('Идентификаторы частей и изменения доски не совпадают.');
            }
            await client.query('DELETE FROM mutation_parts WHERE mutation_id=$1 AND client_id=$2', key);
            return mutation;
        }, { complete, acknowledge });
    }

    async write({ mutationId, clientId }, prepare, { complete = true, acknowledge = false }) {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            // Staging and committing are serialized through the same lock as ordinary writes.
            const { rows: [row] } = await client.query(`SELECT ${complete ? '*' : 'id'} FROM board WHERE id=1 FOR UPDATE`);
            if (!row) throw new Error('Run npm run db:migrate first');
            const { rows: [previous] } = await client.query('SELECT sequence FROM mutations WHERE id=$1 AND client_id=$2',
                [mutationId, clientId]);
            const mutation = previous ? null : await prepare(client);
            if (!complete) {
                await client.query('COMMIT');
                return null;
            }
            if (previous) {
                await client.query('COMMIT');
                return acknowledge ? { revision: previous.sequence } : document(row);
            }
            const objects = new Map(row.objects.map(object => [object.id, object]));
            mutation.remove.forEach(id => objects.delete(id));
            mutation.upsert.forEach(object => objects.set(object.id, object));
            const title = mutation.title ?? row.title;
            const updated = [...objects.values()];
            const serialized = serializeBoardObjects(updated, title);
            const change = JSON.stringify({ upsert: mutation.upsert, remove: mutation.remove, title: mutation.title });
            const bytes = Buffer.byteLength(change);
            const { rows: [saved] } = await client.query(`
                WITH saved AS (
                    UPDATE board SET title=$1, objects=$2::jsonb, revision=revision+1, updated_at=clock_timestamp()
                    WHERE id=1 RETURNING revision, updated_at
                ), recorded AS (
                    INSERT INTO mutations (id, client_id, sequence) SELECT $3, $4, revision FROM saved
                ), logged AS (
                    INSERT INTO board_changes (revision, mutation, bytes)
                    SELECT revision, $5::jsonb, $6 FROM saved WHERE $5::jsonb IS NOT NULL
                ), pruned AS (
                    DELETE FROM board_changes WHERE revision <= (SELECT revision FROM saved) - $7
                )
                SELECT * FROM saved`, [title, serialized, mutationId, clientId,
                bytes <= MAX_CHANGE_BYTES ? change : null, bytes, CHANGE_HISTORY_LIMIT]);
            await client.query('COMMIT');
            return acknowledge ? { revision: saved.revision } : document({ ...saved, title, objects: updated });
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally { client.release(); }
    }
}
