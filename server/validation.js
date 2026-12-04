import { validateBoardObjects } from '../static/js/document.js';
import { MAX_DOCUMENT_BYTES, MAX_DOCUMENT_MIB, MAX_DOCUMENT_OBJECTS, MAX_MUTATION_PARTS, MUTATION_PART_BYTES } from '../static/js/limits.js';

export class ValidationError extends Error {}
export class IncompleteUploadError extends Error {}

export function serializeBoardObjects(objects, title) {
    if (objects.length > MAX_DOCUMENT_OBJECTS) {
        throw new ValidationError(`На доске может быть не более ${MAX_DOCUMENT_OBJECTS} объектов.`);
    }
    const serialized = JSON.stringify(objects);
    const emptyDocument = JSON.stringify({ schemaVersion: 1, title, objects: [], revision: 0 });
    if (Buffer.byteLength(serialized) + Buffer.byteLength(emptyDocument) - 2 > MAX_DOCUMENT_BYTES) {
        throw new ValidationError(`Доска превышает ограничение в ${MAX_DOCUMENT_MIB} МБ.`);
    }
    return serialized;
}

const identifier = value => typeof value === 'string' && value.length >= 1 && value.length <= 80;

export function parseMutation(bytes) {
    let data;
    try { data = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { throw new ValidationError('Не удалось прочитать JSON.'); }
    return validateMutation(data);
}

export function validateMutationPart(headers, bytes) {
    const clientId = headers.get('X-Board-Client');
    const mutationId = headers.get('X-Board-Mutation');
    const index = Number(headers.get('X-Board-Part') ?? NaN);
    const count = Number(headers.get('X-Board-Parts') ?? NaN);
    if (!identifier(clientId) || !identifier(mutationId)
        || !Number.isInteger(index) || !Number.isInteger(count)
        || count < 2 || count > MAX_MUTATION_PARTS || index < 0 || index >= count
        || !bytes.length || bytes.length > MUTATION_PART_BYTES
        || (index < count - 1 && bytes.length !== MUTATION_PART_BYTES)) {
        throw new ValidationError('Некорректная часть изменения доски.');
    }
    return { clientId, mutationId, index, count, bytes };
}

export function validateMutation(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ValidationError('Ожидается JSON-объект.');
    if (!identifier(data.mutationId) || !identifier(data.clientId)) throw new ValidationError('Некорректный идентификатор изменения.');
    const upsert = Object.hasOwn(data, 'upsert') ? data.upsert : [];
    try { validateBoardObjects(upsert); }
    catch (error) { throw new ValidationError(error.message); }
    const remove = Object.hasOwn(data, 'remove') ? data.remove : [];
    if (!Array.isArray(remove) || remove.length > MAX_DOCUMENT_OBJECTS || !remove.every(identifier)) {
        throw new ValidationError('Некорректный список удаляемых объектов.');
    }
    const removed = new Set(remove);
    if (upsert.some(object => removed.has(object.id))) throw new ValidationError('Объект нельзя одновременно изменить и удалить.');
    const result = { mutationId: data.mutationId, clientId: data.clientId, upsert, remove };
    if (Object.hasOwn(data, 'title')) {
        if (typeof data.title !== 'string' || !data.title.trim() || data.title.trim().length > 100) {
            throw new ValidationError('Название должно содержать от 1 до 100 символов.');
        }
        result.title = data.title.trim();
    }
    return result;
}
