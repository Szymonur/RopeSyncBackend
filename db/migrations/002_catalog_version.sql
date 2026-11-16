-- 002: wersja katalogu (rejony, sektory, skały, drogi, słowniki)
-- Jeden licznik podbijany przy KAŻDEJ zmianie w tabelach katalogu. Telefon pyta
-- GET /sync/catalog?version=<ostatnia znana> i pobiera katalog tylko wtedy, gdy wersja się zmieniła.
-- Migracja jest idempotentna.

CREATE TABLE IF NOT EXISTS Katalog_wersja (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    wersja BIGINT NOT NULL
);

-- Wartość startowa oparta o czas: po ponownym db:init wersja nie powtórzy się z wcześniejszą
INSERT INTO Katalog_wersja (id, wersja)
VALUES (1, (extract(epoch FROM clock_timestamp()) * 1000)::BIGINT)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION katalog_podbij_wersje() RETURNS trigger AS $$
BEGIN
    UPDATE Katalog_wersja SET wersja = wersja + 1 WHERE id = 1;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Rejony;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Rejony
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Sektory;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Sektory
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Skaly;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Skaly
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Drogi;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Drogi
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Drogi_sportowe_szczegoly;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Drogi_sportowe_szczegoly
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Trady_szczegoly;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Trady_szczegoly
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Bouldery_szczegoly;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Bouldery_szczegoly
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Typy_skaly;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Typy_skaly
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Skale_linowe;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Skale_linowe
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Skale_boulderowe;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Skale_boulderowe
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();

DROP TRIGGER IF EXISTS trg_katalog_wersja ON Style_przejscia;
CREATE TRIGGER trg_katalog_wersja AFTER INSERT OR UPDATE OR DELETE ON Style_przejscia
    FOR EACH STATEMENT EXECUTE FUNCTION katalog_podbij_wersje();
