-- 001: podstawa synchronizacji różnicowej przejść
-- * Przejscia.updated_at  - znacznik ostatniej zmiany (kursor dla GET /ascents/changes)
-- * Usuniete_przejscia    - "nagrobki" usuniętych przejść, żeby usunięcie z weba dotarło do telefonu
-- Migracja jest idempotentna (IF NOT EXISTS / OR REPLACE).

ALTER TABLE Przejscia ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS Usuniete_przejscia (
    id_przejscia TEXT PRIMARY KEY,
    id_uzytkownika INTEGER NOT NULL,
    usunieto TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_usuniete_przejscia_sync ON Usuniete_przejscia(id_uzytkownika, usunieto);
CREATE INDEX IF NOT EXISTS idx_przejscia_sync ON Przejscia(id_uzytkownika, updated_at);
CREATE INDEX IF NOT EXISTS idx_przejscia_uzytkownik_data ON Przejscia(id_uzytkownika, data DESC);

-- Każda modyfikacja przejścia podbija updated_at
CREATE OR REPLACE FUNCTION przejscia_touch_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_przejscia_updated_at ON Przejscia;
CREATE TRIGGER trg_przejscia_updated_at
    BEFORE UPDATE ON Przejscia
    FOR EACH ROW EXECUTE FUNCTION przejscia_touch_updated_at();

-- Każde usunięcie przejścia (dowolną drogą) zostawia nagrobek
CREATE OR REPLACE FUNCTION przejscia_zapisz_usuniecie() RETURNS trigger AS $$
BEGIN
    INSERT INTO Usuniete_przejscia (id_przejscia, id_uzytkownika)
    VALUES (OLD.id_przejscia, OLD.id_uzytkownika)
    ON CONFLICT (id_przejscia) DO UPDATE
        SET usunieto = now(), id_uzytkownika = EXCLUDED.id_uzytkownika;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_przejscia_usuniecie ON Przejscia;
CREATE TRIGGER trg_przejscia_usuniecie
    AFTER DELETE ON Przejscia
    FOR EACH ROW EXECUTE FUNCTION przejscia_zapisz_usuniecie();

-- Ponowne dodanie przejścia o tym samym ID kasuje jego nagrobek
CREATE OR REPLACE FUNCTION przejscia_usun_nagrobek() RETURNS trigger AS $$
BEGIN
    DELETE FROM Usuniete_przejscia WHERE id_przejscia = NEW.id_przejscia;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_przejscia_dodanie ON Przejscia;
CREATE TRIGGER trg_przejscia_dodanie
    AFTER INSERT ON Przejscia
    FOR EACH ROW EXECUTE FUNCTION przejscia_usun_nagrobek();
