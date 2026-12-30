import request from "supertest";
import app from "../app.js";
import { query } from "../db/db.js";
import { DEV_PASSWORD, SEED_PASSWORD } from "./env.js";

export const api = () => request(app);

export interface Session {
    accessToken: string;
    refreshToken: string;
    userId: number;
    isDeveloper: boolean;
}

export const login = async (username: string, password = SEED_PASSWORD): Promise<Session> => {
    const res = await api().post("/auth/login").send({ username, password });
    if (res.status !== 200) throw new Error(`Logowanie ${username}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
};

export const loginDeveloper = () => login("developer", DEV_PASSWORD);

export const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

// Unikalne nazwy/ID, żeby testy nie zależały od siebie nawzajem
let counter = 0;
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

// Dowolna istniejąca skała z seeda (Sokoliki) i dowolna droga sportowa
export const anyRock = async () =>
    (await query("SELECT id_skaly, nazwa_skaly FROM Skaly ORDER BY id_skaly LIMIT 1")).rows[0] as {
        id_skaly: number;
        nazwa_skaly: string;
    };

export const anyRoute = async () =>
    (await query("SELECT id_drogi FROM Drogi_sportowe_szczegoly ORDER BY id_drogi LIMIT 1")).rows[0].id_drogi as string;

// Poprawny timeline v2 (format z docs/timeline-format.md)
export const timelineV2 = (events: { type: string; tStartS: number; tEndS: number; [k: string]: unknown }[] = []) => ({
    version: 2,
    source: "device",
    sessionUid: unique("ses").slice(0, 32),
    startTime: "2027-01-05T17:20:00.000Z",
    durationS: 412.5,
    routeLengthM: 14.6,
    maxForceN: 3120,
    anchor: { tS: 301.2, heightM: 14.6 },
    events,
    profile: [
        [0, 0],
        [1, 0.3],
    ],
});

export const measurement = (id = unique("pomiar")) => ({
    id_sesji: id,
    id_urzadzenia: "0a1b2c3d",
    start_pomiaru: "2027-01-05T17:20:00.000Z",
    koniec_pomiaru: "2027-01-05T17:26:52.500Z",
    max_wysokosc: 14.6,
    min_wysokosc: -0.1,
    max_sila: 3120,
    liczba_zdarzen: 2,
    utracone_proc: 1.5,
    oprogramowanie: "2.1.0",
});
