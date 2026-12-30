import "dotenv/config";
import pool from "./db.js";
import { runMigrations } from "./migrate.js";
import * as argon2 from "argon2";
import * as fs from "fs";
import * as crypto from "crypto";
import { routeIdFor } from "../utils/routeId.js";

const getDeterministicUUID = (rockName: string, routeName: string): string => routeIdFor(rockName, routeName);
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
    // Seed może być uruchomiony bez wcześniejszego startu serwera - schemat musi być aktualny
    await runMigrations();

    // Cała transakcja na JEDNYM połączeniu (BEGIN na puli mógłby trafić na inne połączenie niż reszta)
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        console.log("Rozpoczęto transakcję seeding-u...");

        // --- KROK 1: Wgranie podstawowych słowników ---
        await client.query(initialDictionariesSql);
        console.log("Słowniki (Typy skaly, Style przejscia) dodane.");

        // --- KROK 2: Wczytanie i import danych z pliku JSON ---
        const rawData = fs.readFileSync('db/sokoliki_routes.json', 'utf-8');
        const areas: Area[] = JSON.parse(rawData);

        // Dodanie głównego rejonu
        const rejonRes = await client.query<{ id_rejonu: number }>(`
            INSERT INTO Rejony (nazwa_rejonu, kraj) 
            VALUES ($1, $2) 
            ON CONFLICT (nazwa_rejonu) DO UPDATE SET nazwa_rejonu = EXCLUDED.nazwa_rejonu 
            RETURNING id_rejonu
        `, ['Sokoliki', 'Polska']);
        const idRejonu = rejonRes.rows[0].id_rejonu;

        // Wyceny: słownik francuska <-> Kurtyka zakłada migracja 005, a wycenę Kurtyki z pliku
        // przelicza na klucz ta sama funkcja w bazie (kurtyka_na_francuska) - jedno źródło przeliczeń
        const gradeKeys = new Map<string, string>();
        const gradeKeyFor = async (grade: string | null): Promise<string> => {
            const label = grade ?? "";
            if (!gradeKeys.has(label)) {
                const r = await client.query<{ key: string }>("SELECT kurtyka_na_francuska($1) AS key", [label]);
                gradeKeys.set(label, r.rows[0].key);
            }
            return gradeKeys.get(label)!;
        };
        console.log("Wyceny linowe zaktualizowane.");

        // Iteracja po skałach i drogach z pliku
        for (const area of areas) {
            const rockName = area.area_name;
            const sectorName = rockToSectorMap[rockName] || "Pozostałe skały";

            const sektorRes = await client.query<{ id_sektoru: number }>(`
                INSERT INTO Sektory (nazwa_sektoru, id_rejonu) 
                VALUES ($1, $2) 
                ON CONFLICT (nazwa_sektoru, id_rejonu) DO UPDATE SET nazwa_sektoru = EXCLUDED.nazwa_sektoru
                RETURNING id_sektoru
            `, [sectorName, idRejonu]);
            const idSektoru = sektorRes.rows[0].id_sektoru;

            const skalaRes = await client.query<{ id_skaly: number }>(`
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
                const skalaLinowaKey = await gradeKeyFor(route.grade);

                const drogaInsert = await client.query<{ id_drogi: string }>(`
                    INSERT INTO Drogi (id_drogi, typ_drogi, nazwa_drogi, id_skaly, opis)
                    VALUES ($1, $2, $3, $4, $5)
                    ON CONFLICT (nazwa_drogi, id_skaly) DO NOTHING
                    RETURNING id_drogi
                `, [idDrogi, route.style, route.name, idSkaly, ""]);

                if (drogaInsert.rowCount && drogaInsert.rowCount > 0) {
                    if (route.style === 'Sport' || route.style === 'Mixed trad') {
                        await client.query(`
                            INSERT INTO Drogi_sportowe_szczegoly (id_drogi, dlugosc_drogi, liczba_ringow, skala_linowa)
                            VALUES ($1, $2, $3, $4)
                        `, [idDrogi, route.length_m || null, route.bolts || null, skalaLinowaKey]);
                    } 
                    else if (route.style === 'Trad') {
                        await client.query(`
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

        await client.query(`
            INSERT INTO Uzytkownicy (id_uzytkownika, login, email, haslo, sol, imie, nazwisko) VALUES
              (1, 'szymon_climber', 'szymon@ropesync.test', $1, $2, 'Szymon', 'Urban'),
              (2, 'kasia_alpinistka', 'kasia@ropesync.test', $1, $2, 'Katarzyna', 'Nowak'),
              (3, 'michal_crag', 'michal@ropesync.test', $1, $2, 'Michał', 'Kowalski')
            ON CONFLICT (id_uzytkownika) DO UPDATE 
            SET haslo = EXCLUDED.haslo, sol = EXCLUDED.sol;
        `, [hashedPassword, dummySalt]);

        // Użytkownicy mają jawne ID - licznik SERIAL trzeba przesunąć, inaczej pierwsza rejestracja
        // dostałaby id 1 i skończyła się naruszeniem klucza głównego
        await client.query(
            "SELECT setval(pg_get_serial_sequence('uzytkownicy', 'id_uzytkownika'), (SELECT MAX(id_uzytkownika) FROM Uzytkownicy))",
        );

        // Konto deweloperskie (narzędzia urządzenia w aplikacji). Hasło tylko z .env - nie ma go w repozytorium.
        const devPassword = process.env.DEV_ACCOUNT_PASSWORD;
        if (devPassword && devPassword.length >= 8) {
            const devSalt = crypto.randomBytes(16).toString("hex");
            const devHash = await argon2.hash(devPassword + devSalt, { type: argon2.argon2id });
            await client.query(`
                INSERT INTO Uzytkownicy (login, email, haslo, sol, imie, nazwisko, czy_deweloper)
                VALUES ('developer', 'developer@ropesync.test', $1, $2, 'Konto', 'Deweloperskie', TRUE)
                ON CONFLICT (login) DO UPDATE
                SET haslo = EXCLUDED.haslo, sol = EXCLUDED.sol, czy_deweloper = TRUE;
            `, [devHash, devSalt]);
            console.log("Konto deweloperskie 'developer' gotowe.");
        } else {
            console.warn("Brak DEV_ACCOUNT_PASSWORD (min. 8 znaków) w .env - konto deweloperskie pominięte.");
        }

        await client.query(`
            INSERT INTO Obserwacje (id_obserwujacego, id_obserwowanego) VALUES
              (1, 2), (1, 3)
            ON CONFLICT DO NOTHING;
        `);
        console.log("Użytkownicy i obserwacje dodani.");

        // --- KROK 4: Przypisanie Przejść ---
        const wczytaneDrogi = await client.query<{ id_drogi: string }>('SELECT id_drogi FROM Drogi LIMIT 3');
        const routeIds = wczytaneDrogi.rows.map(row => row.id_drogi);

        if (routeIds.length >= 3) {
            await client.query(`
                INSERT INTO Przejscia (id_przejscia, data, timeline_data, notatka, id_uzytkownika, nazwa_stylu, id_drogi) VALUES
                (
                    'p_1', '2025-03-16', 
                    NULL,
                    'Mocne przejście z małym lotem w połowie.', 1, 'RP', $1
                ),
                (
                    'p_2', '2025-04-02', 
                    NULL,
                    'Czysty flesz / OS.', 1, 'OS', $2
                ),
                (
                    'p_3', '2025-04-10', 
                    NULL,
                    'Walka z drogą.', 2, 'Flash', $3
                )
                ON CONFLICT (id_przejscia) DO NOTHING;
            `, [routeIds[0], routeIds[1], routeIds[2]]);
            console.log("Przykładowe przejścia (bez danych z urządzenia) podpięte pod rzeczywiste drogi.");
        } else {
            console.log("Za mało dróg w pliku JSON, aby przypisać testowe przejścia (wymagane min. 3).");
        }

        await client.query("COMMIT");
        console.log("SUKCES! Baza danych zasiliona kompletnymi danymi (Seed zakończony).");

    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Błąd podczas seedowania! Transakcja wycofana.", error);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
};

seed();