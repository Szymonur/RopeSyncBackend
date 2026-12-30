import { beforeAll, describe, expect, it } from "vitest";
import { query } from "../../db/db.js";
import { routeIdFor } from "../../utils/routeId.js";
import { anyRock, api, auth, login, unique, type Session } from "../helpers.js";
import { TEST_GYM } from "../env.js";

let session: Session;
let rock: { id_skaly: number; nazwa_skaly: string };
let gymId: number;

beforeAll(async () => {
    session = await login("szymon_climber");
    rock = await anyRock();
    gymId = (await query("SELECT id_rejonu FROM Rejony WHERE nazwa_rejonu = $1", [TEST_GYM])).rows[0].id_rejonu;
});

const create = (body: Record<string, unknown>) => api().post("/routes").set(auth(session)).send(body);

describe("dodawanie dróg (POST /routes)", () => {
    it("nowa droga na skale: ID deterministyczne z nazw skały i drogi, autor, wycena i długość", async () => {
        const name = unique("Nowa droga");
        const res = await create({ nazwa_drogi: `  ${name}  `, typ_drogi: "Sport", id_skaly: rock.id_skaly, wycena: "6B+", dlugosc_drogi: 18 });
        expect(res.status).toBe(201);
        expect(res.body.route.id_drogi).toBe(routeIdFor(rock.nazwa_skaly, name));

        const row = (
            await query(
                `SELECT d.nazwa_drogi, d.id_autora, s.skala_linowa, s.dlugosc_drogi
                 FROM Drogi d JOIN Drogi_sportowe_szczegoly s USING (id_drogi) WHERE d.id_drogi = $1`,
                [res.body.route.id_drogi],
            )
        ).rows[0];
        expect(row).toMatchObject({ nazwa_drogi: name, id_autora: session.userId, skala_linowa: "6b+", dlugosc_drogi: 18 });
    });

    it("ponowne wysłanie tej samej drogi (synchronizacja offline) jest idempotentne", async () => {
        const body = { nazwa_drogi: unique("Powtorka"), typ_drogi: "Sport", id_skaly: rock.id_skaly, wycena: "5c" };
        const first = await create(body);
        const second = await create({ ...body, id_drogi: first.body.route.id_drogi });
        expect(first.status).toBe(201);
        expect(second.status).toBe(200);
        expect(second.body.route.id_drogi).toBe(first.body.route.id_drogi);
    });

    it("ID niezgodne z nazwami -> 400 z poprawnym ID", async () => {
        const name = unique("Zle ID");
        const res = await create({ nazwa_drogi: name, typ_drogi: "Sport", id_skaly: rock.id_skaly, wycena: "6a", id_drogi: "00000000-0000-0000-0000-000000000000" });
        expect(res.status).toBe(400);
        expect(res.body.id_drogi).toBe(routeIdFor(rock.nazwa_skaly, name));
    });

    it("sztuczna ścianka: droga przez id_rejonu, tylko typ Sport", async () => {
        const ok = await create({ nazwa_drogi: unique("Zolta"), typ_drogi: "Sport", id_rejonu: gymId, wycena: "6a" });
        expect(ok.status).toBe(201);
        // Ścianka ma jedną "skałę" o swojej nazwie - ID liczy się tak samo jak na skałach
        expect(ok.body.route.id_drogi).toBe(routeIdFor(TEST_GYM, await nameOf(ok.body.route.id_drogi)));
        const trad = await create({ nazwa_drogi: unique("Trad"), typ_drogi: "Trad", id_rejonu: gymId, wycena: "6a" });
        expect(trad.status).toBe(400);
    });

    it("id_rejonu skał (nie ścianki) -> 400", async () => {
        const region = (await query("SELECT id_rejonu FROM Rejony WHERE NOT czy_sztuczny LIMIT 1")).rows[0].id_rejonu;
        expect((await create({ nazwa_drogi: unique("X"), typ_drogi: "Sport", id_rejonu: region, wycena: "6a" })).status).toBe(400);
    });

    it("walidacja: nazwa, typ, skała xor ścianka, wycena ze słownika, długość", async () => {
        const base = { nazwa_drogi: unique("Walidacja"), typ_drogi: "Sport", id_skaly: rock.id_skaly, wycena: "6a" };
        expect((await create({ ...base, nazwa_drogi: "   " })).status).toBe(400);
        expect((await create({ ...base, typ_drogi: "Lodowa" })).status).toBe(400);
        expect((await create({ ...base, id_rejonu: gymId })).status).toBe(400);
        expect((await create({ ...base, id_skaly: undefined })).status).toBe(400);
        expect((await create({ ...base, wycena: "VI.3" })).status).toBe(400); // tylko klucze francuskie
        expect((await create({ ...base, dlugosc_drogi: "dlugo" })).status).toBe(400);
        expect((await create({ ...base, id_skaly: 999999 })).status).toBe(404);
    });

    it("wycena łamana (np. 6b+/6c, z migracji dróg z Sokolików) jest w słowniku, więc też przechodzi", async () => {
        // Aplikacja jej nie proponuje (GET /dictionaries/grades pomija klucze łamane)
        const res = await create({ nazwa_drogi: unique("Lamana"), typ_drogi: "Sport", id_skaly: rock.id_skaly, wycena: "6b+/6c" });
        expect(res.status).toBe(201);
    });

    it("wymaga zalogowania", async () => {
        expect((await api().post("/routes").send({})).status).toBe(401);
    });
});

async function nameOf(id: string): Promise<string> {
    return (await query("SELECT nazwa_drogi FROM Drogi WHERE id_drogi = $1", [id])).rows[0].nazwa_drogi;
}
