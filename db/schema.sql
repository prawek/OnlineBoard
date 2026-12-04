BEGIN;
CREATE TABLE IF NOT EXISTS board (
    id integer PRIMARY KEY CHECK (id = 1),
    title text NOT NULL,
    objects jsonb NOT NULL DEFAULT '[]'::jsonb,
    revision integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mutations (
    id text NOT NULL,
    client_id text NOT NULL,
    sequence integer NOT NULL,
    PRIMARY KEY (id, client_id)
);
CREATE TABLE IF NOT EXISTS mutation_parts (
    mutation_id text NOT NULL,
    client_id text NOT NULL,
    part_index integer NOT NULL,
    data bytea NOT NULL,
    uploaded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (mutation_id, client_id, part_index)
);
CREATE TABLE IF NOT EXISTS board_changes (
    revision integer PRIMARY KEY,
    mutation jsonb NOT NULL,
    bytes integer NOT NULL
);
INSERT INTO board (id, title) VALUES (1, 'Моя доска') ON CONFLICT DO NOTHING;
COMMIT;
