import { beforeAll, describe, expect, it } from "vitest";
import { anyRoute, api, auth, login, measurement, timelineV2, unique, type Session } from "../helpers.js";

let owner: Session;
let other: Session;
let routeId: string;

beforeAll(async () => {
    owner = await login("szymon_climber");
    other = await login("kasia_alpinistka");
    routeId = await anyRoute();
});

const fall = { type: "fall", tStartS: 140, tEndS: 142.3, heightM: 8.2, peakForceN: 3120, fallDistanceM: 3.4, confidence: 0.88 };
const clip = { type: "clip", tStartS: 25.1, tEndS: 26.4, heightM: 2.5, peakForceN: 110, confidence: 0.91 };

const add = (session: Session, body: Record<string, unknown>) =>
    api()
        .post("/ascents")
        .set(auth(session))
        .send({ id_przejscia: unique("asc"), data: "2027-01-05", id_drogi: routeId, nazwa_stylu: "RP", ...body });

describe("zapis przejścia (POST /ascents)", () => {
    it("przejście z urządzenia: timeline v2 + pomiar w jednej transakcji, odczyt w szczegółach", async () => {
        const id = unique("dev");
        const pomiar = measurement();
        const res = await add(owner, { id_przejscia: id, nazwa_stylu: "AF", timeline_data: timelineV2([clip, fall]), pomiar });
        expect(res.status).toBe(201);

        const details = await api().get(`/ascents/${id}`).set(auth(owner));
        expect(details.status).toBe(200);
        expect(details.body.ascent.timeline_data).toMatchObject({ version: 2, routeLengthM: 14.6 });
        expect(details.body.ascent.timeline_data.events).toHaveLength(2);
        expect(details.body.ascent.pomiar).toMatchObject({ id_sesji: pomiar.id_sesji, max_sila: 3120, liczba_zdarzen: 2 });
    });

    it("przejście ręczne: bez timeline'u, także pusty obiekt i \"{}\" jako tekst (formularz w telefonie)", async () => {
        expect((await add(owner, {})).status).toBe(201);
        expect((await add(owner, { timeline_data: {} })).status).toBe(201);
        expect((await add(owner, { timeline_data: "{}" })).status).toBe(201);
    });

    it("timeline v2 wysłany jako tekst JSON jest przyjmowany; uszkodzony JSON -> 400", async () => {
        expect((await add(owner, { timeline_data: JSON.stringify(timelineV2([clip])) })).status).toBe(201);
        expect((await add(owner, { timeline_data: "{nie-json" })).status).toBe(400);
    });

    it("odpadnięcie albo blok wyklucza OS, Flash i RP; AF i TR są dozwolone", async () => {
        for (const style of ["OS", "Flash", "RP"]) {
            expect((await add(owner, { nazwa_stylu: style, timeline_data: timelineV2([fall]) })).status, style).toBe(400);
        }
        const block = { type: "block", tStartS: 150, tEndS: 170, heightM: 5 };
        expect((await add(owner, { nazwa_stylu: "RP", timeline_data: timelineV2([block]) })).status).toBe(400);
        expect((await add(owner, { nazwa_stylu: "AF", timeline_data: timelineV2([fall]) })).status).toBe(201);
        expect((await add(owner, { nazwa_stylu: "TR", timeline_data: timelineV2([block]) })).status).toBe(201);
        // Same wpinki nie ograniczają stylu
        expect((await add(owner, { nazwa_stylu: "OS", timeline_data: timelineV2([clip]) })).status).toBe(201);
    });

    it("stary format timeline'u (sprzed v2) i błędne pola są odrzucane", async () => {
        expect((await add(owner, { timeline_data: { maxHeight: 12, events: [], belayRate: 3 } })).status).toBe(400);
        expect((await add(owner, { timeline_data: { ...timelineV2(), version: 1 } })).status).toBe(400);
        expect((await add(owner, { timeline_data: timelineV2([{ type: "dyno", tStartS: 1, tEndS: 2 }]) })).status).toBe(400);
        expect((await add(owner, { timeline_data: { ...timelineV2(), startTime: "wczoraj" } })).status).toBe(400);
    });

    it("walidacja pól przejścia i pomiaru", async () => {
        expect((await add(owner, { data: "05.01.2027" })).status).toBe(400);
        expect((await add(owner, { id_przejscia: "" })).status).toBe(400);
        expect((await add(owner, { notatka: "x".repeat(2001) })).status).toBe(400);
        expect((await add(owner, { id_drogi: "nie-ma-takiej-drogi" })).status).toBe(404);
        expect((await add(owner, { pomiar: { ...measurement(), koniec_pomiaru: "2027-01-05T17:00:00.000Z" } })).status).toBe(400);
        expect((await add(owner, { pomiar: { ...measurement(), max_sila: -5 } })).status).toBe(400);
    });

    it("ponowne wysłanie (synchronizacja po zerwanym połączeniu) jest idempotentne", async () => {
        const id = unique("retry");
        expect((await add(owner, { id_przejscia: id })).status).toBe(201);
        expect((await add(owner, { id_przejscia: id })).status).toBe(200);
        // Ten sam identyfikator u innego użytkownika to konflikt, nie nadpisanie
        expect((await add(other, { id_przejscia: id })).status).toBe(409);
    });

    it("jedna sesja pomiarowa = jedno przejście; konflikt nie zostawia połowy danych", async () => {
        const pomiar = measurement();
        expect((await add(owner, { nazwa_stylu: "AF", timeline_data: timelineV2([fall]), pomiar })).status).toBe(201);
        const secondId = unique("dup");
        const dup = await add(owner, { id_przejscia: secondId, nazwa_stylu: "AF", timeline_data: timelineV2([fall]), pomiar });
        expect(dup.status).toBe(409);
        expect((await api().get(`/ascents/${secondId}`).set(auth(owner))).status).toBe(404);
    });
});

describe("odtworzenie po reinstalacji i usuwanie (GET /ascents/changes)", () => {
    it("pełna lista z pomiarem, potem tylko zmiany od kursora, usunięcia jako deletedIds", async () => {
        const id = unique("restore");
        const pomiar = measurement();
        expect((await add(owner, { id_przejscia: id, nazwa_stylu: "AF", timeline_data: timelineV2([fall]), pomiar })).status).toBe(201);

        // Nowa instalacja aplikacji: bez kursora serwer oddaje wszystko
        const all = await api().get("/ascents/changes").set(auth(owner));
        expect(all.status).toBe(200);
        const restored = all.body.ascents.find((a: { id_przejscia: string }) => a.id_przejscia === id);
        expect(restored.timeline_data.version).toBe(2);
        expect(restored.pomiar.id_sesji).toBe(pomiar.id_sesji);
        expect(all.body.ascents.every((a: { id_uzytkownika: number }) => a.id_uzytkownika === owner.userId)).toBe(true);

        // Usunięcie (np. w wersji webowej) dociera do telefonu
        expect((await api().delete(`/ascents/${id}`).set(auth(owner))).status).toBe(200);
        const changes = await api().get("/ascents/changes").query({ since: all.body.cursor }).set(auth(owner));
        expect(changes.body.deletedIds).toContain(id);
        expect(changes.body.ascents.find((a: { id_przejscia: string }) => a.id_przejscia === id)).toBeUndefined();
        // Ponowne usunięcie jest idempotentne
        expect((await api().delete(`/ascents/${id}`).set(auth(owner))).status).toBe(200);
    });

    it("nie można usunąć cudzego przejścia", async () => {
        const id = unique("foreign");
        expect((await add(owner, { id_przejscia: id })).status).toBe(201);
        expect((await api().delete(`/ascents/${id}`).set(auth(other))).status).toBe(403);
    });

    it("nieprawidłowy kursor -> 400", async () => {
        expect((await api().get("/ascents/changes").query({ since: "nie-data" }).set(auth(owner))).status).toBe(400);
    });
});
