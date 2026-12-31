import { describe, expect, inject, it } from "vitest";
import { query } from "../../db/db.js";
import { api, auth, login, unique, type Session } from "../helpers.js";
import { TEST_GYM } from "../env.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let session: Session;

describe("synchronizacja katalogu (GET /sync/catalog)", () => {
    it("pełny katalog: wszystkie tabele, ścianka z flagą czy_sztuczny", async () => {
        session = await login("szymon_climber");
        const res = await api().get("/sync/catalog").set(auth(session));
        expect(res.status).toBe(200);
        expect(res.body.mode).toBe("full");
        expect(Date.parse(res.body.cursor)).not.toBeNaN();
        for (const table of ["rejony", "sektory", "skaly", "drogi", "drogi_sportowe_szczegoly", "skale_linowe", "style_przejscia"]) {
            expect(Array.isArray(res.body.tables[table]), table).toBe(true);
        }
        expect(res.body.tables.drogi.length).toBeGreaterThan(100); // Sokoliki z seeda
        const gym = res.body.tables.rejony.find((r: { nazwa_rejonu: string }) => r.nazwa_rejonu === TEST_GYM);
        expect(gym?.czy_sztuczny).toBe(1);
        expect(res.body.tables.drogi[0]).toHaveProperty("id_autora");
    });

    it("różnica od kursora: tylko zmienione wiersze i nagrobki usuniętych", async () => {
        // Kursor ma 5 s zakładki - czekamy, aż wiersze z seeda wyjdą poza nią
        const wait = inject("seedDoneAt") + 6000 - Date.now();
        if (wait > 0) await sleep(wait);

        const full = await api().get("/sync/catalog").set(auth(session));
        const rock = full.body.tables.skaly[0];

        const created = await api()
            .post("/routes")
            .set(auth(session))
            .send({ nazwa_drogi: unique("Delta"), typ_drogi: "Sport", id_skaly: rock.id_skaly, wycena: "6a" });
        expect(created.status).toBe(201);
        const id = created.body.route.id_drogi;

        const delta = await api().get("/sync/catalog").query({ since: full.body.cursor }).set(auth(session));
        expect(delta.status).toBe(200);
        expect(delta.body.mode).toBe("delta");
        expect(delta.body.tables.drogi.map((d: { id_drogi: string }) => d.id_drogi)).toContain(id);
        expect(delta.body.tables.drogi.length).toBeLessThan(10);
        expect(delta.body.tables.drogi_sportowe_szczegoly.map((d: { id_drogi: string }) => d.id_drogi)).toContain(id);
        expect(delta.body.tables.skaly).toHaveLength(0);

        // Usunięcie (np. przez administratora) trafia do klientów jako nagrobek
        await query("DELETE FROM Drogi WHERE id_drogi = $1", [id]);
        const afterDelete = await api().get("/sync/catalog").query({ since: delta.body.cursor }).set(auth(session));
        expect(afterDelete.body.deleted.drogi).toContain(id);
        expect(afterDelete.body.deleted.drogi_sportowe_szczegoly).toContain(id);
    });

    it("starsza aplikacja z aktualną wersją katalogu -> unchanged", async () => {
        const full = await api().get("/sync/catalog").set(auth(session));
        const res = await api().get("/sync/catalog").query({ version: full.body.version }).set(auth(session));
        expect(res.body).toMatchObject({ mode: "unchanged", changed: false });
    });

    it("identyfikator instancji bazy: ten sam w katalogu i w przejściach, stały między zapytaniami", async () => {
        const a = await api().get("/sync/catalog").query({ version: "x" }).set(auth(session));
        const b = await api().get("/ascents/changes").set(auth(session));
        expect(a.body.instanceId).toMatch(/^[0-9a-f-]{36}$/);
        expect(b.body.instanceId).toBe(a.body.instanceId);
        expect((await api().get("/sync/catalog").set(auth(session))).body.instanceId).toBe(a.body.instanceId);
    });

    it("nieprawidłowy kursor -> 400", async () => {
        expect((await api().get("/sync/catalog").query({ since: "wczoraj" }).set(auth(session))).status).toBe(400);
    });
});

describe("słowniki", () => {
    it("wyceny linowe od najłatwiejszej, klucze francuskie z odpowiednikami, bez łamanych", async () => {
        const res = await api().get("/dictionaries/grades").set(auth(await login("szymon_climber")));
        expect(res.status).toBe(200);
        const keys = res.body.rope.map((g: { francuska: string }) => g.francuska);
        expect(keys.indexOf("4a")).toBeLessThan(keys.indexOf("6a"));
        expect(keys.indexOf("6a")).toBeLessThan(keys.indexOf("6a+"));
        expect(keys.indexOf("8c+")).toBeLessThan(keys.indexOf("9a"));
        expect(keys.at(-1)).toBe("9c");
        expect(keys.some((k: string) => k.includes("/") || k === "grade")).toBe(false);
        expect(res.body.rope.find((g: { francuska: string }) => g.francuska === "7a")).toMatchObject({ kurtyki: "VI.3" });
        expect(res.body.rope.find((g: { francuska: string }) => g.francuska === "6a")).toMatchObject({ kurtyki: "VI" });
    });

    it("style przejścia", async () => {
        const res = await api().get("/dictionaries/styles").set(auth(await login("szymon_climber")));
        expect(res.status).toBe(200);
        const names = res.body.styles.map((s: { nazwa_stylu: string }) => s.nazwa_stylu);
        expect(names).toEqual(expect.arrayContaining(["OS", "Flash", "RP", "AF", "TR"]));
    });
});
