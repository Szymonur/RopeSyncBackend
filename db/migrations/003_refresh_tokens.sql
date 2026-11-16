-- 003: rejestr wydanych refresh tokenów
-- Refresh token jest ważny tylko wtedy, gdy jego skrót (SHA-256) jest w tej tabeli.
-- Dzięki temu wylogowanie i reset hasła faktycznie unieważniają sesję.
-- Migracja jest idempotentna.

CREATE TABLE IF NOT EXISTS Tokeny_odswiezania (
    token_hash TEXT PRIMARY KEY,
    id_uzytkownika INTEGER NOT NULL REFERENCES Uzytkownicy(id_uzytkownika) ON DELETE CASCADE,
    utworzono TIMESTAMPTZ NOT NULL DEFAULT now(),
    wygasa TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tokeny_odswiezania_uzytkownik ON Tokeny_odswiezania(id_uzytkownika);
