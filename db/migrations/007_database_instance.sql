-- 007: identyfikator instancji bazy danych
-- Losowy UUID nadawany przy zakładaniu bazy (db:init kasuje tabele, więc po resecie powstaje nowy).
-- Serwer przysyła go przy synchronizacji; aplikacja po zmianie identyfikatora wie, że baza została
-- zresetowana, i porzuca kursory synchronizacji (inaczej różnica od starego kursora nie pasowałaby
-- do lokalnych danych z poprzedniej bazy). Migracja jest idempotentna.

CREATE TABLE IF NOT EXISTS Instancja_bazy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    identyfikator UUID NOT NULL DEFAULT gen_random_uuid(),
    utworzono TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO Instancja_bazy (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
