import express, { Request, Response } from "express";
import authenticateAccesJWT from "../utils/authenticateJWT.js";
import pool from "../db/db.js";

const router = express.Router();

// Tabele katalogu wysyłane do aplikacji mobilnej. Klucze i kolumny odpowiadają
// lokalnej bazie SQLite w telefonie (database/catalog/applyCatalog.ts w aplikacji).
const CATALOG_QUERIES: Record<string, string> = {
    typy_skaly: "SELECT materia FROM Typy_skaly",
    skale_linowe: "SELECT francuska, kurtyki, yds, przymiotnikowa FROM Skale_linowe",
    skale_boulderowe: "SELECT font, hueco, krakowska_boulderowa FROM Skale_boulderowe",
    style_przejscia: "SELECT nazwa_stylu FROM Style_przejscia",
    rejony: "SELECT id_rejonu, nazwa_rejonu, kraj, szerokosc_geograficzna, dlugosc_geograficzna FROM Rejony",
    sektory: "SELECT id_sektoru, nazwa_sektoru, id_rejonu, szerokosc_geograficzna, dlugosc_geograficzna FROM Sektory",
    skaly: "SELECT id_skaly, id_sektoru, nazwa_skaly, szerokosc_geograficzna, dlugosc_geograficzna, materia FROM Skaly",
    drogi: "SELECT id_drogi, typ_drogi, nazwa_drogi, id_skaly, data_utworzenia::TEXT AS data_utworzenia, opis FROM Drogi",
    drogi_sportowe_szczegoly:
        "SELECT id_drogi, dlugosc_drogi, liczba_ringow, stanowisko, skala_linowa FROM Drogi_sportowe_szczegoly",
    trady_szczegoly:
        "SELECT id_drogi, dlugosc_drogi, czy_stanowiska::INT AS czy_stanowiska, potrzebny_sprzet, skala_linowa FROM Trady_szczegoly",
    bouldery_szczegoly:
        "SELECT id_drogi, wysokosc, liczba_potrzebnych_crashpadow, skala_boulderowa FROM Bouldery_szczegoly",
};

// Katalog dla trybu offline. Klient podaje ostatnią znaną wersję; gdy nic się nie zmieniło,
// dostaje tylko { changed: false }. W przeciwnym razie dostaje komplet tabel.
// Wymaga migracji 002_catalog_version (npm run db:migrate).
// TODO - dokumentacja swagger
router.get("/catalog", authenticateAccesJWT, async (req: Request, res: Response) => {
    const clientVersion = typeof req.query.version === "string" ? req.query.version : null;

    const client = await pool.connect();
    try {
        // Jedna migawka bazy dla wersji i wszystkich tabel
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

        const versionResult = await client.query(
            "SELECT wersja::TEXT AS wersja FROM Katalog_wersja WHERE id = 1",
        );
        const version: string | undefined = versionResult.rows[0]?.wersja;
        if (!version) {
            await client.query("ROLLBACK");
            return res.status(500).json({ message: "Brak wersji katalogu" });
        }

        if (clientVersion === version) {
            await client.query("COMMIT");
            return res.json({ version, changed: false });
        }

        const tables: Record<string, unknown[]> = {};
        for (const [name, sql] of Object.entries(CATALOG_QUERIES)) {
            const result = await client.query(sql);
            tables[name] = result.rows;
        }

        await client.query("COMMIT");
        return res.json({ version, changed: true, tables });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Catalog sync error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas pobierania katalogu" });
    } finally {
        client.release();
    }
});

export default router;
