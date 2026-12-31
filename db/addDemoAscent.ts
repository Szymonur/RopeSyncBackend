// Przejście pokazowe z czytelnym Heightline'em (dane sztuczne, do zrzutów ekranu w pracy).
//   npm run db:demo-ascent -- <login> ["fragment nazwy drogi"]
// Zdarzenia: 3 wpinki, krótka lina, odpadnięcie i blok, zwykle 1,8 m od siebie (przy domyślnej
// skali osi 45 px/m karty się mieszczą). Wyjątek: odpadnięcie 0,6 m nad wpinką - ich karty
// nachodziłyby na siebie, więc oś przesuwa wyższą kartę w górę i łączy ją kreską z jej wysokością.
// Po uruchomieniu wystarczy synchronizacja w aplikacji (przeciągnięcie listy przejść).
import "dotenv/config";
import { randomUUID } from "node:crypto";
import pool from "./db.js";
import { validateTimeline, type TimelineV2 } from "../utils/timeline.js";

const [, , login, routeQuery] = process.argv;

// Punkty przebiegu wysokości [s, m]; profil 1 Hz powstaje przez interpolację liniową
const KEYPOINTS: [number, number][] = [
    [0, 0], [20, 2.6], [23, 2.6], [38, 4.4], [41, 4.4], [60, 7.4], [63, 7.4],
    [75, 8.0], [77, 5.6], [85, 5.6], [100, 8.0], [115, 9.8], [160, 9.8],
    [178, 11.6], [181, 11.6], [205, 14.0], [215, 14.0], [245, 0], [250, 0],
];

const heightAt = (t: number) => {
    for (let i = 1; i < KEYPOINTS.length; i++) {
        const [t0, h0] = KEYPOINTS[i - 1];
        const [t1, h1] = KEYPOINTS[i];
        if (t <= t1) return h0 + ((h1 - h0) * (t - t0)) / (t1 - t0);
    }
    return KEYPOINTS[KEYPOINTS.length - 1][1];
};

const buildTimeline = (): TimelineV2 => {
    const durationS = KEYPOINTS[KEYPOINTS.length - 1][0];
    const profile: [number, number][] = [];
    for (let t = 0; t <= durationS; t++) profile.push([t, Math.round(heightAt(t) * 100) / 100]);
    return {
        version: 2,
        source: "simulation",
        sessionUid: `demo-${Date.now().toString(36)}`,
        startTime: new Date(Date.now() - durationS * 1000).toISOString(),
        durationS,
        routeLengthM: 14.0,
        maxForceN: 3150,
        anchor: { tS: 205, heightM: 14.0 },
        events: [
            { type: "clip", tStartS: 20, tEndS: 23, heightM: 2.6, peakForceN: 420, confidence: 0.94 },
            { type: "shortRope", tStartS: 38, tEndS: 41, heightM: 4.4, peakForceN: 640, confidence: 0.81 },
            { type: "clip", tStartS: 60, tEndS: 63, heightM: 7.4, peakForceN: 380, confidence: 0.91 },
            { type: "fall", tStartS: 75, tEndS: 77, heightM: 8.0, peakForceN: 3150, fallDistanceM: 2.4, confidence: 0.97 },
            { type: "block", tStartS: 115, tEndS: 160, heightM: 9.8, peakForceN: 780, confidence: 0.88 },
            { type: "clip", tStartS: 178, tEndS: 181, heightM: 11.6, peakForceN: 450, confidence: 0.93 },
        ],
        profile,
    };
};

const run = async () => {
    if (!login) {
        console.error('Użycie: npm run db:demo-ascent -- <login> ["fragment nazwy drogi"]');
        process.exit(1);
    }
    const user = await pool.query<{ id_uzytkownika: number }>("SELECT id_uzytkownika FROM Uzytkownicy WHERE login = $1", [login]);
    if (user.rowCount === 0) throw new Error(`Nie ma użytkownika "${login}"`);

    const route = await pool.query<{ id_drogi: string; nazwa_drogi: string }>(
        `SELECT id_drogi, nazwa_drogi FROM Drogi
         WHERE typ_drogi = 'Sport' AND ($1::text IS NULL OR nazwa_drogi ILIKE '%' || $1 || '%')
         ORDER BY nazwa_drogi LIMIT 1`,
        [routeQuery ?? null],
    );
    if (route.rowCount === 0) throw new Error("Nie znaleziono drogi sportowej");

    const timeline = buildTimeline();
    const error = validateTimeline(timeline);
    if (error) throw new Error(`Niepoprawny timeline: ${error}`);

    const id = randomUUID();
    // Odpadnięcie i blok obciążają linę, więc styl AF
    await pool.query(
        `INSERT INTO Przejscia (id_przejscia, data, timeline_data, notatka, id_uzytkownika, nazwa_stylu, id_drogi)
         VALUES ($1, CURRENT_DATE, $2, $3, $4, 'AF', $5)`,
        [id, timeline, "Przejście pokazowe", user.rows[0].id_uzytkownika, route.rows[0].id_drogi],
    );
    console.log(`Dodano przejście ${id} na drodze "${route.rows[0].nazwa_drogi}" dla ${login}`);
};

run()
    .catch((e) => {
        console.error(e instanceof Error ? e.message : e);
        process.exitCode = 1;
    })
    .finally(() => pool.end());
