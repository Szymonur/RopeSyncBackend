import { beforeAll, describe, expect, it } from "vitest";
import { query } from "../../db/db.js";
import { api, auth, login, unique, type Session } from "../helpers.js";

let me: Session;
let other: Session;

beforeAll(async () => {
    me = await login("kasia_alpinistka");
    other = await login("michal_crag");
    // Przejście drugiej osoby na drodze sportowej z wyceną - statystyki i życiówka nie mogą być puste
    const routeId = (
        await query("SELECT id_drogi FROM Drogi_sportowe_szczegoly WHERE skala_linowa = '6a' ORDER BY id_drogi LIMIT 1")
    ).rows[0].id_drogi;
    const res = await api()
        .post("/ascents")
        .set(auth(other))
        .send({ id_przejscia: unique("prof"), data: "2027-01-02", id_drogi: routeId, nazwa_stylu: "RP" });
    expect(res.status).toBe(201);
});

const profile = (session: Session, userId: number) => api().get(`/users/${userId}`).set(auth(session));

describe("profil innej osoby (GET /users/:id, /users/:id/stats)", () => {
    it("dane publiczne i liczniki, bez e-maila; można go zobaczyć bez obserwowania", async () => {
        await api().delete(`/users/${other.userId}/followers`).set(auth(me)); // na pewno nie obserwuję
        const res = await profile(me, other.userId);
        expect(res.status).toBe(200);
        expect(res.body.user).toMatchObject({ id: other.userId, username: "michal_crag", isFollowing: false, isMe: false });
        expect(res.body.user.followersCount).toBeTypeOf("number");
        expect(res.body.user.followingCount).toBeTypeOf("number");
        expect(JSON.stringify(res.body)).not.toMatch(/@ropesync\.test/);
    });

    it("obserwowanie zmienia isFollowing i licznik obserwujących", async () => {
        const before = (await profile(me, other.userId)).body.user;
        expect((await api().post(`/users/${other.userId}/followers`).set(auth(me))).status).toBe(201);
        const after = (await profile(me, other.userId)).body.user;
        expect(after.isFollowing).toBe(true);
        expect(after.followersCount).toBe(before.followersCount + 1);
        expect((await api().delete(`/users/${other.userId}/followers`).set(auth(me))).status).toBe(200);
        expect((await profile(me, other.userId)).body.user.isFollowing).toBe(false);
    });

    it("statystyki innej osoby z serwera (te same pola co we własnym profilu)", async () => {
        const res = await api().get(`/users/${other.userId}/stats`).set(auth(me));
        expect(res.status).toBe(200);
        const { stats } = res.body;
        expect(stats.totalCount).toBeGreaterThan(0);
        expect(Array.isArray(stats.gradeChart)).toBe(true);
        expect(Array.isArray(stats.weeklyChart)).toBe(true);
        // Życiówka wskazuje autora - aplikacja buduje z tego link do szczegółów przejścia
        expect(stats.bestSport).toMatchObject({ id_uzytkownika: other.userId });
    });

    it("własny profil: isMe; nieistniejący użytkownik: 404", async () => {
        expect((await profile(me, me.userId)).body.user.isMe).toBe(true);
        expect((await profile(me, 999999)).status).toBe(404);
    });
});
