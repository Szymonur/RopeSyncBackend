-- 005: prawdziwy słownik wycen linowych (francuska ↔ Kurtyka ↔ YDS ↔ brytyjska przymiotnikowa)
-- Wcześniej import z Sokolików wpisywał do kolumny "francuska" wycenę Kurtyki małymi literami.
-- Kluczem jest teraz wycena francuska (stosowana na ściankach), a etykieta Kurtyki (skałki w Polsce)
-- jest atrybutem. Przeliczenia są przybliżone – za podstawę przyjęto tabelę porównawczą skal
-- z artykułu "Grade (climbing)" (Wikipedia); w dolnym zakresie (IV–VI-) jeden stopień Kurtyki = jeden
-- stopień francuski, żeby każda wycena Kurtyki miała własny klucz.
-- ID dróg nie zależą od wyceny, więc przejścia i reakcje zostają nietknięte.

INSERT INTO Skale_linowe (francuska, kurtyki, yds, przymiotnikowa) VALUES
    ('1', 'I', '5.0', 'M'),
    ('2', 'II', '5.1', 'M'),
    ('3', 'III', '5.3', 'D'),
    ('3+', 'III+', '5.4', 'VD'),
    ('4a', 'IV', '5.4', 'VD'),
    ('4b', 'IV+', '5.5', 'S'),
    ('4c', 'V-', '5.6', 'HS'),
    ('5a', 'V', '5.7', 'VS'),
    ('5b', 'V+', '5.8', 'HVS'),
    ('5c', 'VI-', '5.9', 'HVS'),
    ('6a', 'VI', '5.10a', 'E1'),
    ('6a+', 'VI+', '5.10b', 'E1'),
    ('6b', 'VI.1', '5.10c', 'E2'),
    ('6b+', 'VI.1+', '5.10d', 'E2'),
    ('6c', 'VI.2', '5.11a', 'E3'),
    ('6c+', 'VI.2+', '5.11b', 'E4'),
    ('7a', 'VI.3', '5.11d', 'E4'),
    ('7a+', 'VI.3+', '5.12a', 'E5'),
    ('7b', 'VI.4', '5.12b', 'E5'),
    ('7b+', 'VI.4/4+', '5.12c', 'E6'),
    ('7c', 'VI.4+', '5.12d', 'E6'),
    ('7c+', 'VI.5', '5.13a', 'E7'),
    ('8a', 'VI.5+', '5.13b', 'E7'),
    ('8a+', 'VI.5+/6', '5.13c', 'E8'),
    ('8b', 'VI.6', '5.13d', 'E8'),
    ('8b+', 'VI.6+', '5.14a', 'E9'),
    ('8c', 'VI.7', '5.14b', 'E9'),
    ('8c+', 'VI.7+', '5.14c', 'E10'),
    ('9a', 'VI.8', '5.14d', 'E10'),
    ('9a+', 'VI.8+', '5.15a', 'E11'),
    ('9b', 'VI.9', '5.15b', 'E11'),
    ('9b+', 'VI.9+', '5.15c', 'E11'),
    ('9c', 'VI.10', '5.15d', 'E11'),
    ('grade', 'Brak wyceny', 'Nieznana', 'Nieznana')
ON CONFLICT (francuska) DO UPDATE
    SET kurtyki = EXCLUDED.kurtyki, yds = EXCLUDED.yds, przymiotnikowa = EXCLUDED.przymiotnikowa;

-- Wycena Kurtyki -> klucz słownika. Obsługuje wyceny łamane ("VI.1+/2", "VI+/VI.1", "III - IV"):
-- jeśli łamana wycena ma własny wiersz (np. 7b+ = VI.4/4+), zwraca go; w przeciwnym razie dopisuje
-- wiersz "<fr dolna>/<fr górna>" z etykietą Kurtyki taką jak w źródle. Nieznana wycena -> 'grade'.
CREATE OR REPLACE FUNCTION kurtyka_na_francuska(wycena TEXT) RETURNS TEXT AS $$
DECLARE
    label TEXT := btrim(wycena);
    parts TEXT[];
    upper_part TEXT;
    lo Skale_linowe%ROWTYPE;
    hi Skale_linowe%ROWTYPE;
    klucz TEXT;
BEGIN
    IF label IS NULL OR label = '' OR upper(label) = 'GRADE' THEN
        RETURN 'grade';
    END IF;

    -- Wycena z własnym wierszem (także łamana). Tylko wiersze z kluczem francuskim -
    -- stare klucze (Kurtyka małymi literami) mają tę samą etykietę, dopóki migracja ich nie usunie.
    SELECT francuska INTO klucz FROM Skale_linowe
    WHERE kurtyki = label AND francuska ~ '^[1-9][abc]?\+?(/[1-9][abc]?\+?)?$'
    LIMIT 1;
    IF klucz IS NOT NULL THEN
        RETURN klucz;
    END IF;

    parts := regexp_split_to_array(label, '\s*/\s*|\s+-\s+');
    IF array_length(parts, 1) <> 2 THEN
        RETURN 'grade';
    END IF;

    -- Skrót górnej części: "VI.1+/2" = VI.1+ / VI.2, "VI.1/1+" = VI.1 / VI.1+
    upper_part := parts[2];
    IF upper_part ~ '^\d' AND parts[1] ~ '^VI\.' THEN
        upper_part := 'VI.' || upper_part;
    END IF;

    SELECT * INTO lo FROM Skale_linowe WHERE kurtyki = parts[1] AND francuska ~ '^[1-9][abc]?\+?$' LIMIT 1;
    SELECT * INTO hi FROM Skale_linowe WHERE kurtyki = upper_part AND francuska ~ '^[1-9][abc]?\+?$' LIMIT 1;
    IF lo.francuska IS NULL OR hi.francuska IS NULL THEN
        RETURN 'grade';
    END IF;
    IF lo.francuska = hi.francuska THEN
        RETURN lo.francuska;
    END IF;

    klucz := lo.francuska || '/' || hi.francuska;
    INSERT INTO Skale_linowe (francuska, kurtyki, yds, przymiotnikowa)
    VALUES (klucz, label, lo.yds || '/' || hi.yds,
            CASE WHEN lo.przymiotnikowa = hi.przymiotnikowa THEN lo.przymiotnikowa
                 ELSE lo.przymiotnikowa || '/' || hi.przymiotnikowa END)
    ON CONFLICT (francuska) DO NOTHING;
    RETURN klucz;
END;
$$ LANGUAGE plpgsql;

-- Przepięcie istniejących dróg ze starych kluczy (Kurtyka małymi literami) na klucze francuskie.
-- Stary klucz rozpoznajemy po tym, że jest równy LOWER(kurtyki) i nie jest wyceną francuską z listy wyżej.
CREATE TEMP TABLE stare_wyceny ON COMMIT DROP AS
SELECT francuska AS stary, kurtyka_na_francuska(kurtyki) AS nowy
FROM Skale_linowe
WHERE francuska = lower(kurtyki)
  AND francuska <> 'grade'
  AND francuska !~ '^[1-9][abc]?\+?(/[1-9][abc]?\+?)?$';

UPDATE Drogi_sportowe_szczegoly d SET skala_linowa = s.nowy
FROM stare_wyceny s WHERE d.skala_linowa = s.stary AND s.nowy <> s.stary;

UPDATE Trady_szczegoly d SET skala_linowa = s.nowy
FROM stare_wyceny s WHERE d.skala_linowa = s.stary AND s.nowy <> s.stary;

DELETE FROM Skale_linowe w
USING stare_wyceny s
WHERE w.francuska = s.stary AND s.nowy <> s.stary
  AND NOT EXISTS (SELECT 1 FROM Drogi_sportowe_szczegoly WHERE skala_linowa = w.francuska)
  AND NOT EXISTS (SELECT 1 FROM Trady_szczegoly WHERE skala_linowa = w.francuska);
