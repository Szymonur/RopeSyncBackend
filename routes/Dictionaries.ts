import express, { Request, Response } from "express";
import authenticateAccesJWT from "../utils/authenticateJWT.js";
import { query } from "../db/db.js";
import { gradeRank } from "../utils/gradeRank.js";

const router = express.Router();

/**
 * @openapi
 * /dictionaries/styles:
 *   get:
 *     tags:
 *       - Dictionaries
 *     summary: Get available ascent styles
 *     description: Returns a list of possible climbing styles (e.g., RP, OS, Flash).
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of ascent styles
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error during styles retrieval
 */
router.get("/styles", authenticateAccesJWT, async (_req: Request, res: Response) => {
    try {
        const result = await query(`SELECT nazwa_stylu FROM Style_przejscia ORDER BY nazwa_stylu ASC;`);
        return res.json({
            message: "Pobrano możliwe style przejść",
            styles: result.rows,
        });
    } catch (error) {
        console.error("List styles error:", error);
        return res
            .status(500)
            .json({ message: "Błąd serwera podczas pobierania styli przejść" });
    }
});

/**
 * @openapi
 * /dictionaries/grades:
 *   get:
 *     tags:
 *       - Dictionaries
 *     summary: Słowniki wycen
 *     description: Skala linowa (klucz francuski + Kurtyka, YDS) i boulderowa (Font + Hueco, krakowska). Używane przy dodawaniu drogi.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Słowniki wycen
 *       401:
 *         description: Unauthorized
 */
router.get("/grades", authenticateAccesJWT, async (_req: Request, res: Response) => {
    try {
        const [rope, boulder] = await Promise.all([
            query("SELECT francuska, kurtyki, yds FROM Skale_linowe WHERE francuska <> 'grade' AND francuska NOT LIKE '%/%' ORDER BY francuska"),
            query("SELECT font, hueco, krakowska_boulderowa FROM Skale_boulderowe ORDER BY font"),
        ]);
        // Kolejność od najłatwiejszej - wspólna reguła porządku wycen (utils/gradeRank.ts)
        const ropeSorted = [...rope.rows].sort((a, b) => gradeRank(a.francuska) - gradeRank(b.francuska));
        return res.json({ rope: ropeSorted, boulder: boulder.rows });
    } catch (error) {
        console.error("List grades error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas pobierania wycen" });
    }
});

export default router;
