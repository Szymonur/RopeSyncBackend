import express, { Request, Response } from "express";
import authenticateAccesJWT from "../utils/authenticateJWT.js";
import pool from "../db/db.js";

const router = express.Router();

// Tabele katalogu wysyłane do aplikacji mobilnej. Klucze i kolumny odpowiadają lokalnej
// bazie SQLite w telefonie (database/catalog/applyCatalog.ts w aplikacji).
// Kolejność ma znaczenie: rodzic przed dzieckiem (klucze obce przy wstawianiu w telefonie).
const CATALOG: { name: string; columns: string; key: string }[] = [
    { name: "typy_skaly", key: "materia", columns: "materia" },
    { name: "skale_linowe", key: "francuska", columns: "francuska, kurtyki, yds, przymiotnikowa" },
    { name: "skale_boulderowe", key: "font", columns: "font, hueco, krakowska_boulderowa" },
    { name: "style_przejscia", key: "nazwa_stylu", columns: "nazwa_stylu" },
    {
        name: "rejony",
        key: "id_rejonu",
        columns: "id_rejonu, nazwa_rejonu, kraj, szerokosc_geograficzna, dlugosc_geograficzna, czy_sztuczny::INT AS czy_sztuczny",
    },
    { name: "sektory", key: "id_sektoru", columns: "id_sektoru, nazwa_sektoru, id_rejonu, szerokosc_geograficzna, dlugosc_geograficzna" },
    { name: "skaly", key: "id_skaly", columns: "id_skaly, id_sektoru, nazwa_skaly, szerokosc_geograficzna, dlugosc_geograficzna, materia" },
    {
        name: "drogi",
        key: "id_drogi",
        columns: "id_drogi, typ_drogi, nazwa_drogi, id_skaly, data_utworzenia::TEXT AS data_utworzenia, opis, id_autora",
    },
    { name: "drogi_sportowe_szczegoly", key: "id_drogi", columns: "id_drogi, dlugosc_drogi, liczba_ringow, stanowisko, skala_linowa" },
    {
        name: "trady_szczegoly",
        key: "id_drogi",
        columns: "id_drogi, dlugosc_drogi, czy_stanowiska::INT AS czy_stanowiska, potrzebny_sprzet, skala_linowa",
    },
    { name: "bouldery_szczegoly", key: "id_drogi", columns: "id_drogi, wysokosc, liczba_potrzebnych_crashpadow, skala_boulderowa" },
];

// Zapas na transakcje, które zaczęły się przed wydaniem kursora, a zatwierdziły po nim.
// Telefon robi upsert, więc powtórzone wiersze nie szkodzą.
const CURSOR_OVERLAP_MS = 5000;

/**
 * @openapi
 * /sync/catalog:
 *   get:
 *     tags:
 *       - Sync
 *     summary: Katalog dróg do pracy offline (pełny albo różnica)
 *     description: |
 *       Zwraca katalog (rejony, sektory, skały, drogi, szczegóły dróg i słowniki) do lokalnej bazy telefonu.
 *       - bez parametrów – pełny katalog i kursor (`mode: "full"`),
 *       - `since=<kursor>` – tylko wiersze zmienione od kursora i klucze usuniętych (`mode: "delta"`),
 *       - `version=<wersja>` – tryb zgodności ze starszą aplikacją: pełny katalog albo `changed: false`.
 *       Kursor z odpowiedzi należy podać przy następnym zapytaniu. Wszystkie tabele są czytane z jednej migawki bazy.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: since
 *         schema:
 *           type: string
 *           format: date-time
 *         description: Kursor z poprzedniej odpowiedzi
 *       - in: query
 *         name: version
 *         schema:
 *           type: string
 *         description: (przestarzałe) ostatnia znana wersja katalogu
 *     responses:
 *       200:
 *         description: Katalog albo jego różnica
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/CatalogResponse'
 *       400:
 *         description: Nieprawidłowy kursor
 *       401:
 *         description: Brak autoryzacji
 *       500:
 *         description: Błąd serwera
 */
router.get("/catalog", authenticateAccesJWT, async (req: Request, res: Response) => {
    const sinceRaw = typeof req.query.since === "string" ? req.query.since : "";
    const legacyVersion = typeof req.query.version === "string" ? req.query.version : null;

    let since: Date | null = null;
    if (sinceRaw) {
        const parsed = new Date(sinceRaw);
        if (Number.isNaN(parsed.getTime())) {
            return res.status(400).json({ message: "Nieprawidłowy parametr since (ISO 8601)" });
        }
        since = new Date(parsed.getTime() - CURSOR_OVERLAP_MS);
    }

    const client = await pool.connect();
    try {
        // Jedna migawka bazy dla kursora, wersji i wszystkich tabel
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

        const meta = await client.query(
            `SELECT now() AS now,
                    (SELECT wersja::TEXT FROM Katalog_wersja WHERE id = 1) AS wersja,
                    (SELECT identyfikator::TEXT FROM Instancja_bazy WHERE id = 1) AS instancja`,
        );
        const cursor = new Date(meta.rows[0].now).toISOString();
        const version: string | null = meta.rows[0].wersja;
        // Identyfikator bazy - inny po jej resecie; aplikacja porzuca wtedy kursor i pobiera pełny katalog
        const instanceId: string | null = meta.rows[0].instancja;

        // Starsza aplikacja: bez zmian od jej wersji -> nic nie wysyłamy
        if (!since && legacyVersion !== null && legacyVersion === version) {
            await client.query("COMMIT");
            return res.json({ mode: "unchanged", changed: false, version, cursor, instanceId });
        }

        const tables: Record<string, unknown[]> = {};
        const deleted: Record<string, string[]> = {};

        for (const table of CATALOG) {
            const result = since
                ? await client.query(`SELECT ${table.columns} FROM ${table.name} WHERE zmieniono > $1`, [since])
                : await client.query(`SELECT ${table.columns} FROM ${table.name}`);
            tables[table.name] = result.rows;
        }

        if (since) {
            const removed = await client.query(
                "SELECT tabela, klucz FROM Katalog_usuniete WHERE usunieto > $1",
                [since],
            );
            for (const row of removed.rows) {
                (deleted[row.tabela] ??= []).push(row.klucz);
            }
        }

        await client.query("COMMIT");
        return res.json({
            mode: since ? "delta" : "full",
            changed: true,
            version,
            cursor,
            instanceId,
            tables,
            deleted,
        });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Catalog sync error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas pobierania katalogu" });
    } finally {
        client.release();
    }
});

export default router;
