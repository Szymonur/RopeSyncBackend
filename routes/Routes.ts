import express, { Request, Response } from "express";
import authenticateAccesJWT from "../utils/authenticateJWT.js";
import pool, { query } from "../db/db.js";
import { normalizeName, routeIdFor } from "../utils/routeId.js";
import { likePattern } from "../utils/security.js";

const router = express.Router();

/**
 * @openapi
 * /routes:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get filtered routes
 *     description: Returns a list of climbing routes filtered by name, grade, type, or sector ID.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: nazwa_drogi
 *         schema:
 *           type: string
 *         description: Route name filter
 *       - in: query
 *         name: skala
 *         schema:
 *           type: string
 *         description: Grade filter
 *       - in: query
 *         name: typ_drogi
 *         schema:
 *           type: string
 *         description: Route type filter (e.g., sportowa, trad, boulder)
 *       - in: query
 *         name: id_sektoru
 *         schema:
 *           type: integer
 *         description: Sector ID filter
 *     responses:
 *       200:
 *         description: List of filtered routes
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Route'
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error during routes retrieval
 */
router.get("/", authenticateAccesJWT, async (_req: Request, res: Response) => {
	const { nazwa_drogi, skala, typ_drogi, id_sektoru } = _req.query;
    const queryText = `
        SELECT 
            d.id_drogi,
            d.typ_drogi,
            d.nazwa_drogi,
            s.nazwa_skaly,
            COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS wycena,
            r.nazwa_rejonu
        FROM Drogi d
        JOIN Skaly s ON d.id_skaly = s.id_skaly
        JOIN Sektory sek ON s.id_sektoru = sek.id_sektoru
        JOIN Rejony r ON sek.id_rejonu = r.id_rejonu
        LEFT JOIN Drogi_sportowe_szczegoly ds ON d.id_drogi = ds.id_drogi
        LEFT JOIN Trady_szczegoly dt ON d.id_drogi = dt.id_drogi
        LEFT JOIN Bouldery_szczegoly db ON d.id_drogi = db.id_drogi
        WHERE 
            ($1::TEXT IS NULL OR d.nazwa_drogi ILIKE $1)
            AND ($2::TEXT IS NULL OR COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) = $2)
            AND ($3::TEXT IS NULL OR d.typ_drogi = $3)
            AND ($4::TEXT IS NULL OR sek.id_sektoru = $4::INTEGER);`;
    try {
        // Tylko pojedyncze wartości tekstowe (?a=1&a=2 albo ?a[b]=1 dałyby tablicę lub obiekt)
        const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);
        const sectorId = text(id_sektoru);
        if (sectorId !== null && !/^\d{1,9}$/.test(sectorId)) {
            return res.status(400).json({ message: "Nieprawidłowe id_sektoru" });
        }
        const values = [
            text(nazwa_drogi) === null ? null : likePattern(text(nazwa_drogi) as string),
            text(skala),
            text(typ_drogi),
            sectorId,
        ];
        const result = await query(queryText, values);
		
        res.json(result.rows); 
    } catch (error) {
        console.error("Error fetching filtered routes:", error);
        res.status(500).json({ message: "Błąd serwera podczas pobierania dróg" });
    }
});

/**
 * @openapi
 * /routes/search:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Search routes by name
 *     description: Returns a list of routes matching the search query.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: query
 *         required: true
 *         schema:
 *           type: string
 *         description: Search query for route name
 *     responses:
 *       200:
 *         description: List of routes matching the search query
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 routes:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Route'
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error during routes search
 */
router.get("/search", authenticateAccesJWT, async (req: Request, res: Response) => {
    try {
        const searchQuery = typeof req.query.query === "string" ? req.query.query : "";
        if (!searchQuery) {
            return res.json({ routes: [] });
        }
        
        const result = await query(`
            SELECT 
                d.id_drogi, 
                d.typ_drogi, 
                d.nazwa_drogi, 
                sk.nazwa_skaly,  
                sk.id_sektoru,     
                sek.id_rejonu,     
                COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS skala,
                COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS wycena,
                r.nazwa_rejonu
            FROM Drogi d
            JOIN Skaly sk ON sk.id_skaly = d.id_skaly
            JOIN Sektory sek ON sk.id_sektoru = sek.id_sektoru -- dołączono tabelę Sektory
            JOIN Rejony r ON sek.id_rejonu = r.id_rejonu
            LEFT JOIN Drogi_sportowe_szczegoly ds ON d.id_drogi = ds.id_drogi
            LEFT JOIN Trady_szczegoly dt ON d.id_drogi = dt.id_drogi
            LEFT JOIN Bouldery_szczegoly db ON d.id_drogi = db.id_drogi
            WHERE d.nazwa_drogi ILIKE $1
            ORDER BY d.nazwa_drogi ASC
            LIMIT 50
        `, [likePattern(searchQuery)]);
        
        res.json({ routes: result.rows });

    } catch (error) {
        console.error("Error searching routes:", error);
        res.status(500).json({ message: "Internal server error" });
    }
});

/**
 * @openapi
 * /routes/{id}:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get route details
 *     description: Returns detailed information about a specific climbing route, including its location and technical details.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Route ID
 *     responses:
 *       200:
 *         description: Route details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Route'
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Route not found
 *       500:
 *         description: Server error during route detail retrieval
 */
router.get("/:id", authenticateAccesJWT, async (req: Request, res: Response) => {
    try {
        const routeId = req.params.id;
        const queryText = `
            SELECT 
                d.id_drogi,
                d.typ_drogi,
                d.nazwa_drogi,
                d.opis,
                s.nazwa_skaly,
                sek.nazwa_sektoru,
                r.nazwa_rejonu,
                COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS skala,
                COALESCE(ds.dlugosc_drogi, dt.dlugosc_drogi) AS dlugosc_drogi,
                ds.liczba_ringow,
                ds.stanowisko,
                dt.czy_stanowiska,
                dt.potrzebny_sprzet,
                db.wysokosc,
                db.liczba_potrzebnych_crashpadow
            FROM Drogi d
            JOIN Skaly s ON d.id_skaly = s.id_skaly
            JOIN Sektory sek ON s.id_sektoru = sek.id_sektoru
            JOIN Rejony r ON sek.id_rejonu = r.id_rejonu
            LEFT JOIN Drogi_sportowe_szczegoly ds ON d.id_drogi = ds.id_drogi
            LEFT JOIN Trady_szczegoly dt ON d.id_drogi = dt.id_drogi
            LEFT JOIN Bouldery_szczegoly db ON d.id_drogi = db.id_drogi
			LEFT JOIN Skale_linowe sl ON sl.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)
			WHERE d.id_drogi = $1;
        `;
        
        const result = await query(queryText, [routeId]);
        
        if (result.rows.length === 0) {
            return res.status(404).json({ message: "Nie znaleziono drogi" });
        }
        res.json(result.rows[0]);
    } catch (error) {
        console.error("Error fetching route details:", error);
        res.status(500).json({ message: "Internal server error" });
	}
});




const ROUTE_TYPES = ["Sport", "Trad", "Mixed trad", "Boulder"];
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 1000;

const optionalInt = (value: unknown, min: number, max: number): number | null | undefined => {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

/**
 * @openapi
 * /routes:
 *   post:
 *     tags:
 *       - Routes
 *     summary: Dodanie nowej drogi przez użytkownika
 *     description: |
 *       Droga trafia do katalogu widocznego dla wszystkich. Należy podać dokładnie jedno z pól:
 *       `id_skaly` (droga w skałach) albo `id_rejonu` sztucznej ścianki (wtedy tylko typ `Sport`).
 *       ID drogi jest deterministyczne (SHA-256 z nazwy skały i nazwy drogi), więc telefon offline liczy
 *       je sam; jeśli klient poda `id_drogi`, musi się ono zgadzać z wyliczonym. Ponowne dodanie tej samej
 *       drogi zwraca istniejący rekord (200) – żądanie jest idempotentne.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/NewRoute'
 *     responses:
 *       201:
 *         description: Droga dodana
 *       200:
 *         description: Taka droga już istnieje (zwrócono istniejącą)
 *       400:
 *         description: Błąd walidacji (typ, wycena, skała, ścianka)
 *       401:
 *         description: Brak autoryzacji
 *       404:
 *         description: Nie znaleziono skały lub ścianki
 *       409:
 *         description: Konflikt identyfikatora drogi
 *       500:
 *         description: Błąd serwera
 */
router.post("/", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = Number(req.user?.id);
    const body = req.body ?? {};

    const name = typeof body.nazwa_drogi === "string" ? normalizeName(body.nazwa_drogi) : "";
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
        return res.status(400).json({ message: `Nazwa drogi: 1-${MAX_NAME_LENGTH} znaków` });
    }
    const type = body.typ_drogi;
    if (!ROUTE_TYPES.includes(type)) {
        return res.status(400).json({ message: `typ_drogi: ${ROUTE_TYPES.join(", ")}` });
    }
    const hasRock = body.id_skaly !== undefined && body.id_skaly !== null;
    const hasGym = body.id_rejonu !== undefined && body.id_rejonu !== null;
    if (hasRock === hasGym) {
        return res.status(400).json({ message: "Podaj dokładnie jedno z pól: id_skaly albo id_rejonu (ścianka)" });
    }
    const grade = typeof body.wycena === "string" ? body.wycena.trim().toLowerCase() : "";
    if (!grade) {
        return res.status(400).json({ message: "Brak wyceny (klucz skali francuskiej albo Font)" });
    }
    const description =
        typeof body.opis === "string" && body.opis.trim().length > 0 ? body.opis.trim() : null;
    if (description && description.length > MAX_DESCRIPTION_LENGTH) {
        return res.status(400).json({ message: `Opis może mieć maks. ${MAX_DESCRIPTION_LENGTH} znaków` });
    }
    const length = optionalInt(body.dlugosc_drogi, 1, 2000);
    const bolts = optionalInt(body.liczba_ringow, 0, 200);
    if (length === undefined || bolts === undefined) {
        return res.status(400).json({ message: "dlugosc_drogi i liczba_ringow muszą być liczbami całkowitymi" });
    }
    const boulderHeight = Number(body.wysokosc);
    if (type === "Boulder" && !(boulderHeight > 0 && boulderHeight <= 50)) {
        return res.status(400).json({ message: "Boulder wymaga wysokości (m)" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Skała docelowa i informacja, czy to sztuczna ścianka
        const rockResult = hasRock
            ? await client.query(
                  `SELECT s.id_skaly, s.nazwa_skaly, r.czy_sztuczny
                   FROM Skaly s
                   JOIN Sektory sek ON sek.id_sektoru = s.id_sektoru
                   JOIN Rejony r ON r.id_rejonu = sek.id_rejonu
                   WHERE s.id_skaly = $1`,
                  [Number(body.id_skaly)],
              )
            : await client.query(
                  `SELECT s.id_skaly, s.nazwa_skaly, r.czy_sztuczny
                   FROM Rejony r
                   JOIN Sektory sek ON sek.id_rejonu = r.id_rejonu
                   JOIN Skaly s ON s.id_sektoru = sek.id_sektoru
                   WHERE r.id_rejonu = $1
                   ORDER BY s.id_skaly
                   LIMIT 1`,
                  [Number(body.id_rejonu)],
              );
        const rock = rockResult.rows[0];
        if (!rock) {
            await client.query("ROLLBACK");
            return res.status(404).json({ message: hasRock ? "Nie znaleziono skały" : "Nie znaleziono ścianki" });
        }
        if (hasGym && !rock.czy_sztuczny) {
            await client.query("ROLLBACK");
            return res.status(400).json({ message: "Podany rejon nie jest sztuczną ścianką" });
        }
        if (rock.czy_sztuczny && type !== "Sport") {
            await client.query("ROLLBACK");
            return res.status(400).json({ message: "Na sztucznej ściance można dodać tylko drogę typu Sport" });
        }

        const routeId = routeIdFor(rock.nazwa_skaly, name);
        if (body.id_drogi !== undefined && body.id_drogi !== routeId) {
            await client.query("ROLLBACK");
            return res.status(400).json({ message: "id_drogi nie zgadza się z nazwą skały i drogi", id_drogi: routeId });
        }

        // Wycena musi istnieć w słowniku odpowiedniej skali
        const gradeResult =
            type === "Boulder"
                ? await client.query("SELECT 1 FROM Skale_boulderowe WHERE font = $1", [grade])
                : await client.query("SELECT 1 FROM Skale_linowe WHERE francuska = $1", [grade]);
        if ((gradeResult.rowCount ?? 0) === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({ message: "Nieznana wycena" });
        }

        const inserted = await client.query(
            `INSERT INTO Drogi (id_drogi, typ_drogi, nazwa_drogi, id_skaly, opis, id_autora)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING`,
            [routeId, type, name, rock.id_skaly, description, userId],
        );

        if ((inserted.rowCount ?? 0) === 0) {
            // Ta sama droga już jest (np. ponowiona synchronizacja) -> idempotentnie zwracamy istniejącą
            const existing = await client.query(
                "SELECT id_drogi, typ_drogi, nazwa_drogi, id_skaly FROM Drogi WHERE id_drogi = $1",
                [routeId],
            );
            await client.query("ROLLBACK");
            const route = existing.rows[0];
            if (route && route.id_skaly === rock.id_skaly && route.nazwa_drogi === name) {
                return res.json({ message: "Droga już istnieje", route });
            }
            return res.status(409).json({ message: "Droga o takiej nazwie już istnieje na tej skale" });
        }

        if (type === "Sport") {
            await client.query(
                `INSERT INTO Drogi_sportowe_szczegoly (id_drogi, dlugosc_drogi, liczba_ringow, skala_linowa)
                 VALUES ($1, $2, $3, $4)`,
                [routeId, length, bolts, grade],
            );
        } else if (type === "Boulder") {
            await client.query(
                `INSERT INTO Bouldery_szczegoly (id_drogi, wysokosc, skala_boulderowa) VALUES ($1, $2, $3)`,
                [routeId, boulderHeight, grade],
            );
        } else {
            await client.query(
                `INSERT INTO Trady_szczegoly (id_drogi, dlugosc_drogi, skala_linowa) VALUES ($1, $2, $3)`,
                [routeId, length, grade],
            );
        }

        await client.query("COMMIT");
        return res.status(201).json({
            message: "Droga dodana",
            route: {
                id_drogi: routeId,
                typ_drogi: type,
                nazwa_drogi: name,
                id_skaly: rock.id_skaly,
                nazwa_skaly: rock.nazwa_skaly,
                wycena: grade,
                opis: description,
                id_autora: userId,
            },
        });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        console.error("Create route error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas dodawania drogi" });
    } finally {
        client.release();
    }
});

export default router;
