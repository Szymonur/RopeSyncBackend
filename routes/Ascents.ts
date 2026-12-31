import express, { Request, Response } from "express";
import authenticateAccesJWT from "../utils/authenticateJWT.js";
import pool, { query } from "../db/db.js";
import {
    TimelineV2,
    isEmptyTimeline,
    styleConflictsWithTimeline,
    validateTimeline,
} from "../utils/timeline.js";
import { Measurement, parseMeasurement } from "../utils/measurement.js";

const router = express.Router();

const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

const safeJson = (value: string): unknown => {
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
};

// Podsumowanie pomiaru dołączane do przejścia (NULL, gdy przejście dodane ręcznie)
const MEASUREMENT_JSON = `(SELECT json_build_object(
        'id_sesji', pw.id_sesji, 'id_urzadzenia', pw.id_urzadzenia,
        'start_pomiaru', pw.start_pomiaru, 'koniec_pomiaru', pw.koniec_pomiaru,
        'max_wysokosc', pw.max_wysokosc, 'min_wysokosc', pw.min_wysokosc, 'max_sila', pw.max_sila,
        'liczba_zdarzen', pw.liczba_zdarzen, 'utracone_proc', pw.utracone_proc, 'oprogramowanie', pw.oprogramowanie)
    FROM Pomiary_wyciagow pw WHERE pw.id_przejscia = p.id_przejscia) AS pomiar`;

/**
 * @openapi
 * /ascents/sync-diff:
 *   post:
 *     tags:
 *       - Ascents
 *     summary: (przestarzałe) Porównanie list przejść telefonu i serwera
 *     description: |
 *       Starszy mechanizm synchronizacji, zastąpiony przez GET /ascents/changes. Klient wysyła ID przejść,
 *       które zna; serwer zwraca przejścia, których klient nie ma, oraz ID, których nie ma już na serwerze.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               ascentsUUID:
 *                 type: array
 *                 maxItems: 20000
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Brakujące przejścia (ascents) i ID usunięte na serwerze (missingIds)
 *       400:
 *         description: ascentsUUID nie jest tablicą
 *       401:
 *         description: Brak autoryzacji
 */
router.post("/sync-diff", authenticateAccesJWT, async (req: Request, res: Response) => {	
   try {
		const userId = (req.user as any).id;
		const { ascentsUUID } = req.body ?? {};
		if (!Array.isArray(ascentsUUID) || ascentsUUID.length > 20000) {
			return res.status(400).json({ message: "ascentsUUID musi być tablicą identyfikatorów" });
		}
		const knownIds: string[] = ascentsUUID.filter((id: unknown) => typeof id === "string");
		// ID znane klientowi, których nie ma już na serwerze (np. usunięte z weba)
		const missing = await query(
			`SELECT x.id FROM unnest($2::text[]) AS x(id)
			 WHERE NOT EXISTS (
				SELECT 1 FROM Przejscia p WHERE p.id_przejscia = x.id AND p.id_uzytkownika = $1
			 )`,
			[userId, knownIds],
		);
		// console.error("ascentsUUID", ascentsUUID);
		
		const result = await query(
			`SELECT
			p.id_przejscia,
			p.data::TEXT,
			p.timeline_data,
			p.notatka,
			p.id_uzytkownika,
			p.nazwa_stylu,
			d.id_drogi,
			d.nazwa_drogi,
			d.typ_drogi,
			u.imie,
			u.nazwisko,
			u.login as username,
			COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS wycena
			FROM przejscia p
			JOIN drogi d ON d.id_drogi = p.id_drogi 
			JOIN uzytkownicy u on p.id_uzytkownika = u.id_uzytkownika
			LEFT JOIN Drogi_sportowe_szczegoly ds ON ds.id_drogi = d.id_drogi
			LEFT JOIN Trady_szczegoly dt ON dt.id_drogi = d.id_drogi
			LEFT JOIN Bouldery_szczegoly db ON db.id_drogi = d.id_drogi
			WHERE p.id_uzytkownika = $1
			AND p.id_przejscia != ALL($2::text[])
			ORDER BY p.data DESC, p.id_przejscia DESC;`, [userId, knownIds]
       );
       return res.json({
           message: "Pobrano niezsynchronizowane przejscia",
           ascents: result.rows,
           missingIds: missing.rows.map((row) => row.id),
       });
   } catch (error) {
       console.error("List unsync ascents error:", error);
       return res
           .status(500)
           .json({ message: "Błąd serwera podczas pobierania niezsynchronizowanych przejść" });
   }
});

/**
 * @openapi
 * /ascents/count:
 *   get:
 *     tags:
 *       - Ascents
 *     summary: Get ascents count
 *     description: Returns the number of ascents for current user.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Ascents count and user status
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error during ascents count
 */
router.get("/count", authenticateAccesJWT, async (req: Request, res: Response) => {	
    const userId = (req.user as any).id;	
    try {
        const countResult = await query(
            "SELECT COUNT(*) as count FROM przejscia WHERE id_uzytkownika = $1;",
            [userId],
        );
        return res.json({
            count: parseInt(countResult.rows[0].count)
        });
    } catch (error) {
        console.error("Get reactions error:", error);
        return res
            .status(500)
            .json({ message: "Błąd serwera podczas pobierania liczby przejść" });
    }
});

/**
 * @openapi
 * /ascents/changes:
 *   get:
 *     tags:
 *       - Ascents
 *     summary: Zmiany w przejściach od kursora (synchronizacja różnicowa)
 *     description: |
 *       Zwraca przejścia użytkownika dodane lub zmienione od `since` (z timeline_data i podsumowaniem pomiaru)
 *       oraz ID przejść usuniętych (nagrobki). Bez `since` – wszystkie przejścia (pierwsza synchronizacja,
 *       np. po ponownej instalacji aplikacji). Kursor z odpowiedzi należy podać przy następnym zapytaniu;
 *       serwer cofa go o 5 s, a klient robi upsert, więc powtórzone wiersze nie szkodzą.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: since
 *         schema:
 *           type: string
 *           format: date-time
 *     responses:
 *       200:
 *         description: Zmienione przejścia, usunięte ID i nowy kursor
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ascents:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Ascent'
 *                 deletedIds:
 *                   type: array
 *                   items:
 *                     type: string
 *                 cursor:
 *                   type: string
 *                   format: date-time
 *                 instanceId:
 *                   type: string
 *                   format: uuid
 *                   description: Identyfikator bazy - zmienia się po jej resecie; klient porzuca wtedy kursor
 *       400:
 *         description: Nieprawidłowy kursor
 *       401:
 *         description: Brak autoryzacji
 */
router.get("/changes", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = (req.user as any).id;
    const sinceRaw = typeof req.query.since === "string" ? req.query.since : "";

    let since: Date | null = null;
    if (sinceRaw) {
        const parsed = new Date(sinceRaw);
        if (Number.isNaN(parsed.getTime())) {
            return res.status(400).json({ message: "Nieprawidłowy parametr since (ISO 8601)" });
        }
        // Zakładka 5 s na transakcje zatwierdzone tuż po wydaniu kursora; klient robi upsert, więc powtórki nie szkodzą
        since = new Date(parsed.getTime() - 5000);
    }

    try {
        // Kursor pobieramy PRZED odczytem zmian - nic nie wypadnie między kolejnymi synchronizacjami
        const nowResult = await query(
            "SELECT now() AS now, (SELECT identyfikator::TEXT FROM Instancja_bazy WHERE id = 1) AS instancja",
        );
        const cursor = new Date(nowResult.rows[0].now).toISOString();
        const instanceId: string | null = nowResult.rows[0].instancja;

        const changed = await query(
            `SELECT
                p.id_przejscia,
                p.data::TEXT,
                p.timeline_data,
                p.notatka,
                p.id_uzytkownika,
                p.nazwa_stylu,
                p.id_drogi,
                ${MEASUREMENT_JSON}
            FROM Przejscia p
            WHERE p.id_uzytkownika = $1
            AND ($2::timestamptz IS NULL OR p.updated_at > $2)
            ORDER BY p.updated_at ASC`,
            [userId, since],
        );

        const deleted = since
            ? await query(
                  "SELECT id_przejscia FROM Usuniete_przejscia WHERE id_uzytkownika = $1 AND usunieto > $2",
                  [userId, since],
              )
            : { rows: [] as { id_przejscia: string }[] };

        return res.json({
            ascents: changed.rows,
            deletedIds: deleted.rows.map((row) => row.id_przejscia),
            cursor,
            instanceId,
        });
    } catch (error) {
        console.error("Ascent changes error:", error);
        return res
            .status(500)
            .json({ message: "Błąd serwera podczas pobierania zmian przejść" });
    }
});


/**
 * @openapi
 * /ascents:
 *   get:
 *     tags:
 *       - Ascents
 *     summary: Get user ascents
 *     description: Returns a list of climbing ascents for the currently authenticated user.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of ascents
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 ascents:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Ascent'
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error during ascents retrieval
 */
router.get("/", authenticateAccesJWT, async (req: Request, res: Response) => {
   try {
		const userId = (req.user as any).id;
		const result = await query(
			`SELECT
			p.id_przejscia,
			p.data::TEXT,
			p.timeline_data,
			p.notatka,
			p.id_uzytkownika,
			p.nazwa_stylu,
			d.id_drogi,
			d.nazwa_drogi,
			d.typ_drogi,
			u.imie,
			u.nazwisko,
			u.login as username,
			COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS wycena
			FROM przejscia p
			JOIN drogi d ON d.id_drogi = p.id_drogi 
			JOIN uzytkownicy u on p.id_uzytkownika = u.id_uzytkownika
			LEFT JOIN Drogi_sportowe_szczegoly ds ON ds.id_drogi = d.id_drogi
			LEFT JOIN Trady_szczegoly dt ON dt.id_drogi = d.id_drogi
			LEFT JOIN Bouldery_szczegoly db ON db.id_drogi = d.id_drogi
			WHERE p.id_uzytkownika = $1
			ORDER BY p.data DESC, p.id_przejscia DESC;`, [userId]
       );
       return res.json({
           message: "Pobrano przejscia",
           ascents: result.rows,
       });
   } catch (error) {
       console.error("List ascents error:", error);
       return res
           .status(500)
           .json({ message: "Błąd serwera podczas pobierania dróg" });
   }
});

/**
 * @openapi
 * /ascents:
 *   post:
 *     tags:
 *       - Ascents
 *     summary: Dodanie przejścia (ręcznie albo z urządzenia)
 *     description: |
 *       Zapisuje przejście użytkownika. ID przejścia generuje klient (UUID), więc żądanie jest idempotentne:
 *       ponowienie tej samej synchronizacji zwraca 200 bez duplikatu.
 *       Przejście z urządzenia RopeSync zawiera `timeline_data` w formacie v2 (zdarzenia, wysokość, siła)
 *       i `pomiar` (podsumowanie sesji) – oba są zapisywane w jednej transakcji.
 *       Jeśli w timeline jest odpadnięcie lub blok, styl nie może być OS, Flash ani RP.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/NewAscent'
 *     responses:
 *       201:
 *         description: Przejście zapisane
 *       200:
 *         description: Przejście było już zapisane (ponowienie)
 *       400:
 *         description: Błąd walidacji (data, styl, timeline_data, pomiar)
 *       401:
 *         description: Brak autoryzacji
 *       404:
 *         description: Droga nie istnieje
 *       409:
 *         description: Przejście lub sesja o tym ID należy do innego użytkownika
 *       500:
 *         description: Błąd serwera
 */
router.post("/", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = Number(req.user?.id);
    const { data, id_drogi, timeline_data, notatka, nazwa_stylu, id_przejscia, pomiar } =
        req.body ?? {};

    if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(401).json({ message: "Nieprawidłowy użytkownik" });
    }
    if (!id_przejscia || typeof id_przejscia !== "string" || id_przejscia.length > 64) {
        return res.status(400).json({ message: "Brak lub nieprawidłowe id_przejscia" });
    }
    if (!id_drogi || typeof id_drogi !== "string") {
        return res.status(400).json({ message: "Brak id_drogi" });
    }
    if (!data || typeof data !== "string" || !isIsoDate(data)) {
        return res.status(400).json({ message: "Nieprawidłowa data (YYYY-MM-DD)" });
    }
    if (notatka !== undefined && notatka !== null && (typeof notatka !== "string" || notatka.length > 2000)) {
        return res.status(400).json({ message: "Notatka może mieć maks. 2000 znaków" });
    }

    const style =
        typeof nazwa_stylu === "string" && nazwa_stylu.trim().length > 0
            ? nazwa_stylu.trim()
            : "RP";

    // Timeline: brak (przejście ręczne) albo format v2 z urządzenia
    // Telefon wysyła timeline jako tekst JSON z lokalnej bazy (ręczne przejście = "{}")
    let timeline: TimelineV2 | null = null;
    const parsed = typeof timeline_data === "string" ? safeJson(timeline_data) : timeline_data;
    if (typeof timeline_data === "string" && timeline_data.trim() !== "" && parsed === null) {
        return res.status(400).json({ message: "timeline_data: niepoprawny JSON" });
    }
    if (!isEmptyTimeline(parsed)) {
        const timelineError = validateTimeline(parsed);
        if (timelineError) {
            return res.status(400).json({ message: `timeline_data: ${timelineError}` });
        }
        timeline = parsed as TimelineV2;
        if (styleConflictsWithTimeline(style, timeline)) {
            return res.status(400).json({
                message: "Odpadnięcie lub blok wyklucza styl OS, Flash i RP",
            });
        }
    }

    let measurement: Measurement | null = null;
    if (pomiar !== undefined && pomiar !== null) {
        const result = parseMeasurement(pomiar);
        if (typeof result === "string") {
            return res.status(400).json({ message: `pomiar: ${result}` });
        }
        measurement = result;
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const routeExists = await client.query("SELECT 1 FROM Drogi WHERE id_drogi = $1", [id_drogi]);
        if ((routeExists.rowCount ?? 0) === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ message: "Droga o podanym id_drogi nie istnieje" });
        }

        const inserted = await client.query(
            `INSERT INTO Przejscia (id_przejscia, data, notatka, timeline_data, id_uzytkownika, nazwa_stylu, id_drogi)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (id_przejscia) DO NOTHING`,
            [
                id_przejscia,
                data,
                notatka ?? null,
                timeline ? JSON.stringify(timeline) : null,
                userId,
                style,
                id_drogi,
            ],
        );

        // Idempotencja: ponowiona synchronizacja tego samego przejścia nie jest błędem
        if ((inserted.rowCount ?? 0) === 0) {
            const owner = await client.query(
                "SELECT id_uzytkownika FROM Przejscia WHERE id_przejscia = $1",
                [id_przejscia],
            );
            await client.query("ROLLBACK");
            if (Number(owner.rows[0]?.id_uzytkownika) !== userId) {
                return res.status(409).json({ message: "Przejście o takim id już istnieje" });
            }
            return res.json({ message: "Przejście było już zapisane" });
        }

        if (measurement) {
            const savedMeasurement = await client.query(
                `INSERT INTO Pomiary_wyciagow (id_sesji, id_urzadzenia, start_pomiaru, koniec_pomiaru,
                    max_wysokosc, min_wysokosc, max_sila, liczba_zdarzen, utracone_proc, oprogramowanie, id_przejscia)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                 ON CONFLICT DO NOTHING`,
                [
                    measurement.id_sesji,
                    measurement.id_urzadzenia,
                    measurement.start_pomiaru,
                    measurement.koniec_pomiaru,
                    measurement.max_wysokosc,
                    measurement.min_wysokosc,
                    measurement.max_sila,
                    measurement.liczba_zdarzen,
                    measurement.utracone_proc,
                    measurement.oprogramowanie,
                    id_przejscia,
                ],
            );
            // Ta sama sesja przypisana już do innego przejścia
            if ((savedMeasurement.rowCount ?? 0) === 0) {
                await client.query("ROLLBACK");
                return res.status(409).json({ message: "Ta sesja pomiarowa jest już przypisana do innego przejścia" });
            }
        }

        await client.query("COMMIT");
        return res.status(201).json({
            message: "Przejście zapisane",
            ascent: {
                id_przejscia,
                data,
                id_drogi,
                notatka: notatka ?? null,
                timeline_data: timeline,
                nazwa_stylu: style,
                id_uzytkownika: userId,
                pomiar: measurement,
            },
        });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        // 23503 = naruszenie klucza obcego (np. nieznany styl przejścia)
        if ((error as { code?: string })?.code === "23503") {
            return res.status(400).json({ message: "Nieprawidłowy styl przejścia lub droga" });
        }
        console.error("Create ascent error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas zapisu przejścia" });
    } finally {
        client.release();
    }
});

/**
 * @openapi
 * /ascents/{ascentId}:
 *   get:
 *     tags:
 *       - Ascents
 *     summary: Get ascent details
 *     description: Returns detailed information about a specific climbing ascent.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: ascentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Ascent details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 ascent:
 *                   $ref: '#/components/schemas/Ascent'
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Ascent not found
 *       500:
 *         description: Server error during ascent detail retrieval
 */
router.get("/:ascentId", authenticateAccesJWT, async (req: Request, res: Response) => {
    const { ascentId } = req.params;

    try {
        const result = await query(
            `SELECT 
                p.id_przejscia, 
                p.data::TEXT, 
                p.notatka, 
                p.timeline_data, 
                p.id_uzytkownika, 
                p.nazwa_stylu, 
                p.id_drogi,
                d.nazwa_drogi,
                d.typ_drogi,
                COALESCE((SELECT sl_w.kurtyki FROM Skale_linowe sl_w WHERE sl_w.francuska = COALESCE(ds.skala_linowa, dt.skala_linowa)), db.skala_boulderowa) AS wycena,
                u.imie,
                u.nazwisko,
                u.login AS username,
                ${MEASUREMENT_JSON}
            FROM Przejscia p
            LEFT JOIN Drogi d ON p.id_drogi = d.id_drogi
            LEFT JOIN Drogi_sportowe_szczegoly ds ON ds.id_drogi = d.id_drogi
            LEFT JOIN Trady_szczegoly dt ON dt.id_drogi = d.id_drogi
            LEFT JOIN Bouldery_szczegoly db ON db.id_drogi = d.id_drogi
            LEFT JOIN Uzytkownicy u ON p.id_uzytkownika = u.id_uzytkownika
            WHERE p.id_przejscia = $1`,
            [ascentId],
        );

        if ((result.rowCount ?? 0) === 0) {
            return res.status(404).json({ message: "Nie znaleziono przejścia" });
        }

        return res.json({
            message: "Pobrano dane przejścia",
            ascent: result.rows[0],
        });
    } catch (error) {
        console.error("Get ascent details error:", error);
        return res
            .status(500)
            .json({ message: "Błąd serwera podczas pobierania szczegółów przejścia" });
    }
});

/**
 * @openapi
 * /ascents/{ascentId}:
 *   delete:
 *     tags:
 *       - Ascents
 *     summary: Delete an ascent
 *     description: Removes a climbing ascent record. Only the owner can delete their ascent.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: ascentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Ascent deleted successfully
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Ascent not found or permission denied
 *       500:
 *         description: Server error during ascent deletion
 */
router.delete("/:ascentId", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = Number((req.user as any)?.id);
    const { ascentId } = req.params;

    if (!ascentId) {
        return res.status(400).json({ message: "Brak id przejścia" });
    }

    try {
        const result = await query(
            "DELETE FROM Przejscia WHERE id_przejscia = $1 AND id_uzytkownika = $2",
            [ascentId, userId],
        );

        if ((result.rowCount ?? 0) === 0) {
            const exists = await query(
                "SELECT 1 FROM Przejscia WHERE id_przejscia = $1",
                [ascentId],
            );
            if ((exists.rowCount ?? 0) > 0) {
                return res
                    .status(403)
                    .json({ message: "Brak uprawnień do usunięcia przejścia" });
            }
            // Idempotencja: przejście już nie istnieje (np. ponowiona synchronizacja)
            return res.json({ message: "Przejście było już usunięte" });
        }

        return res.json({ message: "Przejście usunięte" });
    } catch (error) {
        console.error("Delete ascent error:", error);
        return res
            .status(500)
            .json({ message: "Błąd serwera podczas usuwania przejścia" });
    }
});

/**
 * @openapi
 * /ascents/{ascentId}/reactions:
 *   get:
 *     tags:
 *       - Reactions
 *     summary: Get reactions for an ascent
 *     description: Returns the number of reactions for an ascent and whether the current user has reacted.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: ascentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Reaction count and user status
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error during reactions retrieval
 */
router.get("/:ascentId/reactions", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = (req.user as any).id;
    const { ascentId } = req.params;

    try {
        const countResult = await query(
            "SELECT COUNT(*) as count FROM Reakcje WHERE id_przejscia = $1",
            [ascentId],
        );

        const userReactedResult = await query(
            "SELECT 1 FROM Reakcje WHERE id_uzytkownika = $1 AND id_przejscia = $2",
            [userId, ascentId],
        );

        return res.json({
            count: parseInt(countResult.rows[0].count),
            userReacted: (userReactedResult.rowCount ?? 0) > 0,
        });
    } catch (error) {
        console.error("Get reactions error:", error);
        return res
            .status(500)
            .json({ message: "Błąd serwera podczas pobierania reakcji" });
    }
});

/**
 * @openapi
 * /ascents/{ascentId}/reactions:
 *   post:
 *     tags:
 *       - Reactions
 *     summary: Add a reaction to an ascent
 *     description: Adds a reaction from the current user to a specific ascent.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: ascentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Reaction added
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Ascent not found
 *       500:
 *         description: Server error during reaction creation
 */
router.post("/:ascentId/reactions", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = (req.user as any).id;
    const { ascentId } = req.params;

    try {
        const ascentExists = await query("SELECT 1 FROM Przejscia WHERE id_przejscia = $1", [ascentId]);
        if ((ascentExists.rowCount ?? 0) === 0) {
            return res.status(404).json({ message: "Nie znaleziono przejścia" });
        }

        await query(
            "INSERT INTO Reakcje (id_uzytkownika, id_przejscia) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            [userId, ascentId]
        );
        return res.json({ message: "Reakcja dodana" });
    } catch (error) {
        console.error("Add reaction error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas dodawania reakcji" });
    }
});

/**
 * @openapi
 * /ascents/{ascentId}/reactions:
 *   delete:
 *     tags:
 *       - Reactions
 *     summary: Remove a reaction from an ascent
 *     description: Removes the current user's reaction from a specific ascent.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: ascentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Reaction removed
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Reaction not found
 *       500:
 *         description: Server error during reaction removal
 */
router.delete("/:ascentId/reactions", authenticateAccesJWT, async (req: Request, res: Response) => {
    const userId = (req.user as any).id;
    const { ascentId } = req.params;

    try {
        const result = await query(
            "DELETE FROM Reakcje WHERE id_uzytkownika = $1 AND id_przejscia = $2",
            [userId, ascentId]
        );
        if ((result.rowCount ?? 0) === 0) {
            return res.status(404).json({ message: "Nie znaleziono reakcji użytkownika dla tego przejścia" });
        }
        return res.json({ message: "Reakcja usunięta" });
    } catch (error) {
        console.error("Delete reaction error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas usuwania reakcji" });
    }
});



export default router;
