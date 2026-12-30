// Dodanie sztucznej ścianki wspinaczkowej (tylko administrator - użytkownicy nie dodają ścianek).
//   npm run db:add-gym -- "Karma Dębiec" "Polska" [szerokość] [długość]
// Ścianka = rejon z flagą czy_sztuczny + jeden sektor "Ściana" + jedna "skała" o nazwie ścianki
// (typ skały "Sztuczna"). Użytkownicy dodają na niej drogi typu Sport (POST /routes z id_rejonu).
// Skrypt jest idempotentny: ponowne uruchomienie z tą samą nazwą niczego nie dubluje.
import "dotenv/config";
import pool from "./db.js";
import { normalizeName } from "../utils/routeId.js";

const [, , rawName, country = "Polska", latRaw, lonRaw] = process.argv;

const run = async () => {
    const name = rawName ? normalizeName(rawName) : "";
    if (!name) {
        console.error('Użycie: npm run db:add-gym -- "<nazwa ścianki>" [kraj] [szerokość] [długość]');
        process.exit(1);
    }
    const lat = latRaw !== undefined ? Number(latRaw) : null;
    const lon = lonRaw !== undefined ? Number(lonRaw) : null;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("INSERT INTO Typy_skaly (materia) VALUES ('Sztuczna') ON CONFLICT DO NOTHING");

        const region = await client.query<{ id_rejonu: number; czy_sztuczny: boolean }>(
            `INSERT INTO Rejony (nazwa_rejonu, kraj, szerokosc_geograficzna, dlugosc_geograficzna, czy_sztuczny)
             VALUES ($1, $2, $3, $4, TRUE)
             ON CONFLICT (nazwa_rejonu) DO UPDATE SET nazwa_rejonu = EXCLUDED.nazwa_rejonu
             RETURNING id_rejonu, czy_sztuczny`,
            [name, country, lat, lon],
        );
        const { id_rejonu, czy_sztuczny } = region.rows[0];
        if (!czy_sztuczny) {
            throw new Error(`Rejon "${name}" już istnieje i nie jest ścianką`);
        }

        const sector = await client.query<{ id_sektoru: number }>(
            `INSERT INTO Sektory (nazwa_sektoru, id_rejonu, szerokosc_geograficzna, dlugosc_geograficzna)
             VALUES ('Ściana', $1, $2, $3)
             ON CONFLICT (nazwa_sektoru, id_rejonu) DO UPDATE SET nazwa_sektoru = EXCLUDED.nazwa_sektoru
             RETURNING id_sektoru`,
            [id_rejonu, lat, lon],
        );

        // Nazwa "skały" = nazwa ścianki: ID dróg (hash nazwy skały i drogi) nie zderzą się między ściankami
        const rock = await client.query<{ id_skaly: number }>(
            `INSERT INTO Skaly (id_sektoru, nazwa_skaly, szerokosc_geograficzna, dlugosc_geograficzna, materia)
             VALUES ($1, $2, $3, $4, 'Sztuczna')
             ON CONFLICT (nazwa_skaly, id_sektoru) DO UPDATE SET nazwa_skaly = EXCLUDED.nazwa_skaly
             RETURNING id_skaly`,
            [sector.rows[0].id_sektoru, name, lat, lon],
        );

        await client.query("COMMIT");
        console.log(`Ścianka "${name}": id_rejonu=${id_rejonu}, id_skaly=${rock.rows[0].id_skaly}`);
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Nie udało się dodać ścianki:", error);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
};

run();
