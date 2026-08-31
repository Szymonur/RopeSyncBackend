import "dotenv/config";
import pool from "./db.js"; // W TS zwykle opuszczamy rozszerzenie .js / .ts
import * as argon2 from "argon2";
import * as fs from "fs";
import * as crypto from "crypto";

const getDeterministicUUID = (rockName: string, routeName: string): string => {
    const hash = crypto.createHash('sha256').update(`${rockName}-${routeName}`).digest('hex');
    // Formatowanie do standardu UUID v4/v5 (8-4-4-4-12)
    return [
        hash.substring(0, 8),
        hash.substring(8, 12),
        '4' + hash.substring(13, 16), // Wersja 4
        '8' + hash.substring(17, 20), // Wariant
        hash.substring(20, 32)
    ].join('-');
};

// --- INTERFEJSY TYPÓW DLA DANYCH Z PLIKU JSON ---
interface Route {
    name: string;
    grade: string | null;
    style: string;
    length_m: number | null;
    bolts: number | null;
}

interface Area {
    area_name: string;
    area_url: string;
    routes: Route[];
}

// ---------------------------------------------------------
// SŁOWNIK MAPOWANIA SKAŁ NA SEKTORY W SOKOLIKACH
// ---------------------------------------------------------
const rockToSectorMap: Record<string, string> = {
    "Krzywa Turnia": "Grupa Sukiennic",
    "Sukiennice": "Grupa Sukiennic",
    "Chatka": "Grupa Sukiennic",
    "Stodoła": "Grupa Sukiennic",
    "Michały": "Grupa Sukiennic",
    "Loża": "Grupa Sukiennic",
    "Solarium": "Grupa Sukiennic",
    "Buła": "Grupa Sukiennic",
    "Skałka nad Ogniskiem": "Grupa Sukiennic",
    "Gilotyna": "Grupa Sukiennic",
    "Lama": "Grupa Sokolików",
    "Jastrzębiec": "Grupa Sokolików",
    "Okienna": "Grupa Sokolików",
    "Sokolik Duży": "Grupa Sokolików",
    "Baba": "Grupa Sokolików",
    "Małpia Ścianka": "Grupa Sokolików",
    "Sokolik Mały": "Grupa Sokolików",
    "Sokola Lalka": "Grupa Sokolików",
    "Sokola i Bobrowa Turniczka": "Grupa Sokolików",
    "Ptak": "Grupa Zipserowej i Tępej",
    "Tępa": "Grupa Zipserowej i Tępej",
    "Leśna": "Grupa Zipserowej i Tępej",
    "Zipserowa Czuba": "Grupa Zipserowej i Tępej",
    "Płetwa": "Grupa Zipserowej i Tępej",
    "Husyckie Skały": "Husyckie Skały",
    "Turnia Panfila": "Husyckie Skały",
    "Trzy Korony": "Husyckie Skały",
    "Srebrna Skała": "Husyckie Skały",
    "Jastrzębia Turnia": "Grupa Jastrzębiej Turni",
    "Rogatka": "Grupa Jastrzębiej Turni",
    "Swarożyc": "Grupa Jastrzębiej Turni",
    "Szara Turnia": "Grupa Jastrzębiej Turni",
    "Zapomniana": "Grupa Jastrzębiej Turni",
    "Brzuchata": "Grupa Jastrzębiej Turni",
    "Żyletka": "Grupa Jastrzębiej Turni",
    "Smocza Baszta": "Grupa Jastrzębiej Turni",
    "Bukowe Skały": "Grupa Krzyżnej Skały",
    "Zamkowe Skały": "Grupa Krzyżnej Skały",
    "Krzyżny Michał": "Grupa Krzyżnej Skały",
    "Sokolec": "Grupa Krzyżnej Skały",
    "Krzyżna Skała": "Grupa Krzyżnej Skały",
    "Krzyżna Strażnica": "Grupa Krzyżnej Skały",
    "Skała z Kulą": "Grupa Krzyżnej Skały",
    "Słoń": "Grupa Krzyżnej Skały"
};

const initialDictionariesSql = `
INSERT INTO Typy_skaly (materia) VALUES
  ('Wapien'),
  ('Granit'),
  ('Piaskowiec')
ON CONFLICT (materia) DO NOTHING;

INSERT INTO Style_przejscia (nazwa_stylu) VALUES
  ('OS'), ('Flash'), ('RP'), ('AF'), ('TR')
ON CONFLICT (nazwa_stylu) DO NOTHING;
`;

const seed = async (): Promise<void> => {
    try {
        await pool.query("BEGIN");
        console.log("Rozpoczęto transakcję seeding-u...");

        // --- KROK 1: Wgranie podstawowych słowników ---
        await pool.query(initialDictionariesSql);
        console.log("Słowniki (Typy skaly, Style przejscia) dodane.");

        // --- KROK 2: Wczytanie i import danych z pliku JSON ---
        const rawData = fs.readFileSync('db/sokoliki_routes.json', 'utf-8');
        const areas: Area[] = JSON.parse(rawData);

        // Dodanie głównego rejonu
        const rejonRes = await pool.query<{ id_rejonu: number }>(`
            INSERT INTO Rejony (nazwa_rejonu, kraj) 
            VALUES ($1, $2) 
            ON CONFLICT (nazwa_rejonu) DO UPDATE SET nazwa_rejonu = EXCLUDED.nazwa_rejonu 
            RETURNING id_rejonu
        `, ['Sokoliki', 'Polska']);
        const idRejonu = rejonRes.rows[0].id_rejonu;

        // Dynamiczne wyciąganie wycen z JSON-a do słownika Skale_linowe
        const uniqueGrades = new Set<string>();
        areas.forEach(area => area.routes.forEach(route => {
            if (route.grade && route.grade !== "Grade") uniqueGrades.add(route.grade);
        }));

		await pool.query(`
            INSERT INTO Skale_linowe (francuska, kurtyki, yds, przymiotnikowa)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (francuska) DO NOTHING
        `, ['grade', 'Brak wyceny', 'Nieznana', 'Nieznana']);

        for (const grade of uniqueGrades) {
            const francuskaLow = grade.toLowerCase();
            await pool.query(`
                INSERT INTO Skale_linowe (francuska, kurtyki, yds, przymiotnikowa)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (francuska) DO NOTHING
            `, [francuskaLow, grade, 'Nieznana', 'Nieznana']);
        }
        console.log("Wyceny linowe zaktualizowane.");

        // Iteracja po skałach i drogach z pliku
        for (const area of areas) {
            const rockName = area.area_name;
            const sectorName = rockToSectorMap[rockName] || "Pozostałe skały";

            const sektorRes = await pool.query<{ id_sektoru: number }>(`
                INSERT INTO Sektory (nazwa_sektoru, id_rejonu) 
                VALUES ($1, $2) 
                ON CONFLICT (nazwa_sektoru, id_rejonu) DO UPDATE SET nazwa_sektoru = EXCLUDED.nazwa_sektoru
                RETURNING id_sektoru
            `, [sectorName, idRejonu]);
            const idSektoru = sektorRes.rows[0].id_sektoru;

            const skalaRes = await pool.query<{ id_skaly: number }>(`
                INSERT INTO Skaly (id_sektoru, nazwa_skaly, materia)
                VALUES ($1, $2, $3)
                ON CONFLICT (nazwa_skaly, id_sektoru) DO UPDATE SET nazwa_skaly = EXCLUDED.nazwa_skaly
                RETURNING id_skaly
            `, [idSektoru, rockName, 'Granit']);
            const idSkaly = skalaRes.rows[0].id_skaly;

            for (const route of area.routes) {
                const allowedStyles = ['Sport', 'Mixed trad', 'Trad', 'Boulder'];
                if (!allowedStyles.includes(route.style)) continue; 

                const idDrogi = getDeterministicUUID(rockName, route.name);
                const skalaLinowaKey = (route.grade && route.grade !== "Grade") ? route.grade.toLowerCase() : 'grade'; 

                const drogaInsert = await pool.query<{ id_drogi: string }>(`
                    INSERT INTO Drogi (id_drogi, typ_drogi, nazwa_drogi, id_skaly, opis)
                    VALUES ($1, $2, $3, $4, $5)
                    ON CONFLICT (nazwa_drogi, id_skaly) DO NOTHING
                    RETURNING id_drogi
                `, [idDrogi, route.style, route.name, idSkaly, ""]);

                if (drogaInsert.rowCount && drogaInsert.rowCount > 0) {
                    if (route.style === 'Sport' || route.style === 'Mixed trad') {
                        await pool.query(`
                            INSERT INTO Drogi_sportowe_szczegoly (id_drogi, dlugosc_drogi, liczba_ringow, skala_linowa)
                            VALUES ($1, $2, $3, $4)
                        `, [idDrogi, route.length_m || null, route.bolts || null, skalaLinowaKey]);
                    } 
                    else if (route.style === 'Trad') {
                        await pool.query(`
                            INSERT INTO Trady_szczegoly (id_drogi, dlugosc_drogi, skala_linowa)
                            VALUES ($1, $2, $3)
                        `, [idDrogi, route.length_m || null, skalaLinowaKey]);
                    }
                }
            }
        }
        console.log("Drogi z pliku JSON zaimportowane pomyślnie.");

        // --- KROK 3: Użytkownicy i Obserwacje ---
        const plainPassword = "Password1!";
        const dummySalt = "salt_string_12345";
        const hashedPassword = await argon2.hash(plainPassword + dummySalt, {
            type: argon2.argon2id,
        });

        await pool.query(`
            INSERT INTO Uzytkownicy (id_uzytkownika, login, email, haslo, sol, imie, nazwisko) VALUES
              (1, 'szymon_climber', 'szymon@ropesync.test', $1, $2, 'Szymon', 'Urban'),
              (2, 'kasia_alpinistka', 'kasia@ropesync.test', $1, $2, 'Katarzyna', 'Nowak'),
              (3, 'michal_crag', 'michal@ropesync.test', $1, $2, 'Michał', 'Kowalski')
            ON CONFLICT (id_uzytkownika) DO UPDATE 
            SET haslo = EXCLUDED.haslo, sol = EXCLUDED.sol;
        `, [hashedPassword, dummySalt]);

        await pool.query(`
            INSERT INTO Obserwacje (id_obserwujacego, id_obserwowanego) VALUES
              (1, 2), (1, 3)
            ON CONFLICT DO NOTHING;
        `);
        console.log("Użytkownicy i obserwacje dodani.");

        // --- KROK 4: Przypisanie Przejść ---
        const wczytaneDrogi = await pool.query<{ id_drogi: string }>('SELECT id_drogi FROM Drogi LIMIT 3');
        const routeIds = wczytaneDrogi.rows.map(row => row.id_drogi);

        if (routeIds.length >= 3) {
            await pool.query(`
                INSERT INTO Przejscia (id_przejscia, data, timeline_data, notatka, id_uzytkownika, nazwa_stylu, id_drogi) VALUES
                (
                    'p_1', '2025-03-16', 
                    '{"timeline": [{"timestamp": 40, "height": 1.8, "events": [{"type": "clip", "clipingTime": 1.3, "force": 0.04, "belayRate": 9}]}, {"timestamp": 120, "height": 6.3, "events": [{"type": "clip", "clipingTime": 2, "force": 0.12, "belayRate": 7}]}, {"timestamp": 450, "height": 10.3, "events": [{"type": "fall", "force": 1.3, "duration": 2.5, "fallenDisnace": 4.1}]}, {"timestamp": 600, "height": 16.3, "events": [{"type": "clip", "clipingTime": 2, "force": 0.4, "belayRate": 2}]}, {"timestamp": 980, "height": 20.8, "events": [{"type": "anchor"}]}]}'::jsonb,
                    'Mocne przejście z małym lotem w połowie.', 1, 'RP', $1
                ),
                (
                    'p_2', '2025-04-02', 
                    '{"timeline": [{"timestamp": 30, "height": 2.0, "events": [{"type": "clip", "clipingTime": 1.0, "force": 0.02, "belayRate": 5}]}, {"timestamp": 150, "height": 9.5, "events": [{"type": "clip", "clipingTime": 1.5, "force": 0.08, "belayRate": 6}]}, {"timestamp": 420, "height": 18.0, "events": [{"type": "anchor"}]}]}'::jsonb,
                    'Czysty flesz / OS.', 1, 'OS', $2
                ),
                (
                    'p_3', '2025-04-10', 
                    '{"timeline": [{"timestamp": 50, "height": 3.0, "events": [{"type": "fall", "force": 2.1, "duration": 1.8, "fallenDisnace": 2.5}]}, {"timestamp": 200, "height": 11.0, "events": [{"type": "clip", "clipingTime": 2.5, "force": 0.5, "belayRate": 4}]}, {"timestamp": 550, "height": 20.0, "events": [{"type": "anchor"}]}]}'::jsonb,
                    'Walka z drogą.', 2, 'Flash', $3
                )
                ON CONFLICT (id_przejscia) DO NOTHING;
            `, [routeIds[0], routeIds[1], routeIds[2]]);
            console.log("Przejścia z osiami czasu (Timeline) podpięte pod rzeczywiste drogi!");
        } else {
            console.log("Za mało dróg w pliku JSON, aby przypisać testowe przejścia (wymagane min. 3).");
        }

        await pool.query("COMMIT");
        console.log("SUKCES! Baza danych zasiliona kompletnymi danymi (Seed zakończony).");

    } catch (error) {
        await pool.query("ROLLBACK");
        console.error("Błąd podczas seedowania! Transakcja wycofana.", error);
        process.exit(1);
    } finally {
        await pool.end();
    }
};

seed();