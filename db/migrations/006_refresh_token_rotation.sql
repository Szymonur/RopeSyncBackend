-- 006: rotacja refresh tokenów
-- Każde odświeżenie sesji wydaje nowy refresh token, a poprzedni zostaje oznaczony jako zużyty (uzyty).
-- Tokeny z jednego logowania mają wspólną rodzinę (rodzina). Ponowne użycie zużytego tokenu
-- (po upływie krótkiej tolerancji na ponowienie żądania) oznacza wyciek - cała rodzina jest kasowana.
-- Migracja jest idempotentna.

ALTER TABLE Tokeny_odswiezania ADD COLUMN IF NOT EXISTS rodzina UUID;
ALTER TABLE Tokeny_odswiezania ADD COLUMN IF NOT EXISTS uzyty TIMESTAMPTZ;

UPDATE Tokeny_odswiezania SET rodzina = gen_random_uuid() WHERE rodzina IS NULL;
ALTER TABLE Tokeny_odswiezania ALTER COLUMN rodzina SET DEFAULT gen_random_uuid();
ALTER TABLE Tokeny_odswiezania ALTER COLUMN rodzina SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tokeny_odswiezania_rodzina ON Tokeny_odswiezania(rodzina);
