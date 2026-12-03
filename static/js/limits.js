const MIB = 1024 * 1024;

export const MAX_DOCUMENT_MIB = 16;
export const MAX_DOCUMENT_BYTES = MAX_DOCUMENT_MIB * MIB;
export const MAX_DOCUMENT_OBJECTS = 15_000;

// Keep each request below Netlify's limit, including its base64 wrapper for binary bodies.
export const MAX_REQUEST_BYTES = 4 * MIB + 128 * 1024;
export const MUTATION_PART_BYTES = 3 * MIB;
// Allow room for the IDs of all removed objects when replacing an entire board.
export const MAX_MUTATION_PARTS = 8;
