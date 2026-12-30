-- 004: konto deweloperskie, sztuczne ścianki, drogi dodawane przez użytkowników,
--      różnicowa synchronizacja katalogu i podsumowania pomiarów z urządzenia.
-- Migracja wykonuje się raz (schema_migrations); polecenia DDL są mimo to bezpieczne przy powtórce.

-- 1. Konto deweloperskie: inny widok aplikacji (narzędzia urządzenia, dane na żywo)
ALTER TABLE Uzytkownicy ADD COLUMN IF NOT EXISTS czy_deweloper BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Sztuczna ścianka = rejon z flagą. Pod nią jeden sektor i jedna "skała" (db/addGym.ts).
--    Ścianki dodaje administrator; użytkownik tylko dodaje na nich drogi (wyłącznie typu Sport).
ALTER TABLE Rejony ADD COLUMN IF NOT EXISTS czy_sztuczny BOOLEAN NOT NULL DEFAULT FALSE;
INSERT INTO Typy_skaly (materia) VALUES ('Sztuczna') ON CONFLICT (materia) DO NOTHING;

-- 3. Autor drogi dodanej z aplikacji (NULL = katalog z importu)
ALTER TABLE Drogi ADD COLUMN IF NOT EXISTS id_autora INTEGER
    REFERENCES Uzytkownicy(id_uzytkownika) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_drogi_autor ON Drogi(id_autora);

-- 4. Różnicowa synchronizacja katalogu.
--    Każda tabela katalogu dostaje znacznik ostatniej zmiany, a usunięcia zostawiają nagrobek
--    w Katalog_usuniete. Telefon pyta GET /sync/catalog?since=<kursor> i dostaje tylko różnicę.
CREATE TABLE IF NOT EXISTS Katalog_usuniete (
    tabela TEXT NOT NULL,
    klucz TEXT NOT NULL,
    usunieto TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tabela, klucz)
);
CREATE INDEX IF NOT EXISTS idx_katalog_usuniete_czas ON Katalog_usuniete(usunieto);

-- TG_ARGV[0] = nazwa kolumny klucza głównego tabeli
CREATE OR REPLACE FUNCTION katalog_dotknij() RETURNS trigger AS $$
BEGIN
    NEW.zmieniono = now();
    -- Zmiana klucza (np. ON UPDATE CASCADE w słowniku wycen) = stary klucz znika z telefonu
    IF (to_jsonb(OLD) ->> TG_ARGV[0]) IS DISTINCT FROM (to_jsonb(NEW) ->> TG_ARGV[0]) THEN
        INSERT INTO Katalog_usuniete (tabela, klucz)
        VALUES (TG_TABLE_NAME, to_jsonb(OLD) ->> TG_ARGV[0])
        ON CONFLICT (tabela, klucz) DO UPDATE SET usunieto = now();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION katalog_nagrobek() RETURNS trigger AS $$
BEGIN
    INSERT INTO Katalog_usuniete (tabela, klucz)
    VALUES (TG_TABLE_NAME, to_jsonb(OLD) ->> TG_ARGV[0])
    ON CONFLICT (tabela, klucz) DO UPDATE SET usunieto = now();
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION katalog_usun_nagrobek() RETURNS trigger AS $$
BEGIN
    DELETE FROM Katalog_usuniete
    WHERE tabela = TG_TABLE_NAME AND klucz = to_jsonb(NEW) ->> TG_ARGV[0];
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
    t RECORD;
BEGIN
    FOR t IN
        SELECT * FROM (VALUES
            ('rejony', 'id_rejonu'),
            ('sektory', 'id_sektoru'),
            ('skaly', 'id_skaly'),
            ('drogi', 'id_drogi'),
            ('drogi_sportowe_szczegoly', 'id_drogi'),
            ('trady_szczegoly', 'id_drogi'),
            ('bouldery_szczegoly', 'id_drogi'),
            ('typy_skaly', 'materia'),
            ('skale_linowe', 'francuska'),
            ('skale_boulderowe', 'font'),
            ('style_przejscia', 'nazwa_stylu')
        ) AS v(tabela, klucz)
    LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS zmieniono TIMESTAMPTZ NOT NULL DEFAULT now()', t.tabela);
        EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (zmieniono)', 'idx_' || t.tabela || '_zmieniono', t.tabela);

        EXECUTE format('DROP TRIGGER IF EXISTS trg_katalog_dotknij ON %I', t.tabela);
        EXECUTE format('CREATE TRIGGER trg_katalog_dotknij BEFORE UPDATE ON %I
                        FOR EACH ROW EXECUTE FUNCTION katalog_dotknij(%L)', t.tabela, t.klucz);

        EXECUTE format('DROP TRIGGER IF EXISTS trg_katalog_nagrobek ON %I', t.tabela);
        EXECUTE format('CREATE TRIGGER trg_katalog_nagrobek AFTER DELETE ON %I
                        FOR EACH ROW EXECUTE FUNCTION katalog_nagrobek(%L)', t.tabela, t.klucz);

        EXECUTE format('DROP TRIGGER IF EXISTS trg_katalog_usun_nagrobek ON %I', t.tabela);
        EXECUTE format('CREATE TRIGGER trg_katalog_usun_nagrobek AFTER INSERT ON %I
                        FOR EACH ROW EXECUTE FUNCTION katalog_usun_nagrobek(%L)', t.tabela, t.klucz);
    END LOOP;
END;
$$;

-- 5. Podsumowanie pomiaru z urządzenia (jedna sesja = jedno przejście).
--    Szczegóły (zdarzenia, profil wysokości) są w Przejscia.timeline_data (format v2).
ALTER TABLE Pomiary_wyciagow
    ALTER COLUMN start_pomiaru TYPE TIMESTAMPTZ,
    ALTER COLUMN koniec_pomiaru TYPE TIMESTAMPTZ,
    ALTER COLUMN max_wysokosc DROP NOT NULL,
    ALTER COLUMN min_wysokosc DROP NOT NULL,
    ALTER COLUMN max_sila DROP NOT NULL;
ALTER TABLE Pomiary_wyciagow ADD COLUMN IF NOT EXISTS liczba_zdarzen INTEGER NOT NULL DEFAULT 0 CHECK (liczba_zdarzen >= 0);
ALTER TABLE Pomiary_wyciagow ADD COLUMN IF NOT EXISTS utracone_proc REAL CHECK (utracone_proc BETWEEN 0 AND 100);
ALTER TABLE Pomiary_wyciagow ADD COLUMN IF NOT EXISTS oprogramowanie TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pomiary_przejscie ON Pomiary_wyciagow(id_przejscia);
