import { database } from '../../server/database.js';
import { BoardRepository } from '../../server/repository.js';
import { createHandler } from '../../server/api.js';

// Lazy connection: static builds never need database credentials.
export default async function handler(request) {
    const repository = {
        get: etag => new BoardRepository(database()).get(etag),
        getChanges: since => new BoardRepository(database()).getChanges(since),
        apply: (mutation, acknowledge) => new BoardRepository(database()).apply(mutation, acknowledge),
        applyPart: (part, acknowledge) => new BoardRepository(database()).applyPart(part, acknowledge),
    };
    return createHandler(repository)(request);
}
