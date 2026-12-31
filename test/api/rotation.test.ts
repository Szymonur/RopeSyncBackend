import { afterEach, describe, expect, it } from "vitest";
import { query } from "../../db/db.js";
import { api, login } from "../helpers.js";

const refresh = (refreshToken: string) => api().post("/auth/refresh").send({ refreshToken });
const me = (accessToken: string) => api().get("/users/me").set("Authorization", `Bearer ${accessToken}`);

afterEach(() => {
    delete process.env.REFRESH_REUSE_GRACE_S;
});

describe("rotacja refresh tokenów (POST /auth/refresh)", () => {
    it("każde odświeżenie daje nową parę tokenów; nowe działają", async () => {
        const session = await login("michal_crag");
        const first = await refresh(session.refreshToken);
        expect(first.status).toBe(200);
        expect(first.body.refreshToken).toBeTypeOf("string");
        expect(first.body.refreshToken).not.toBe(session.refreshToken);
        expect((await me(first.body.accessToken)).status).toBe(200);

        const second = await refresh(first.body.refreshToken);
        expect(second.status).toBe(200);
        expect(second.body.refreshToken).not.toBe(first.body.refreshToken);
    });

    it("ponowne użycie zużytego tokenu (wyciek) unieważnia całą sesję tego logowania", async () => {
        process.env.REFRESH_REUSE_GRACE_S = "0";
        const stolen = await login("michal_crag");
        const other = await login("michal_crag"); // drugie urządzenie - osobna sesja

        // Prawowity właściciel odświeża sesję...
        const rotated = await refresh(stolen.refreshToken);
        expect(rotated.status).toBe(200);
        // ...a złodziej próbuje starym tokenem: odmowa i alarm
        expect((await refresh(stolen.refreshToken)).status).toBe(403);
        // Cała rodzina unieważniona - także token, który dostał właściciel (musi zalogować się ponownie)
        expect((await refresh(rotated.body.refreshToken)).status).toBe(403);
        // Inne logowanie tego samego użytkownika działa dalej
        expect((await refresh(other.refreshToken)).status).toBe(200);
    });

    it("tolerancja na ponowienie: zgubiona odpowiedź (słaby zasięg) nie wylogowuje", async () => {
        const session = await login("michal_crag");
        const lost = await refresh(session.refreshToken); // odpowiedź nie dotarła do telefonu
        expect(lost.status).toBe(200);
        const retry = await refresh(session.refreshToken); // telefon ponawia starym tokenem w ciągu 30 s
        expect(retry.status).toBe(200);
        expect((await me(retry.body.accessToken)).status).toBe(200);
        expect((await refresh(retry.body.refreshToken)).status).toBe(200);
    });

    it("wylogowanie starszym (już zrotowanym) tokenem kończy sesję", async () => {
        const session = await login("michal_crag");
        const rotated = await refresh(session.refreshToken);
        expect((await api().post("/auth/logout").send({ refreshToken: session.refreshToken })).status).toBe(200);
        expect((await refresh(rotated.body.refreshToken)).status).toBe(403);
    });

    it("tokeny jednej sesji mają wspólną rodzinę, zużyte są oznaczone", async () => {
        const session = await login("michal_crag");
        const rotated = await refresh(session.refreshToken);
        const { createHash } = await import("node:crypto");
        const hash = (t: string) => createHash("sha256").update(t).digest("hex");
        const rows = (
            await query("SELECT token_hash, rodzina, uzyty FROM Tokeny_odswiezania WHERE token_hash = ANY($1)", [
                [hash(session.refreshToken), hash(rotated.body.refreshToken)],
            ])
        ).rows;
        expect(rows).toHaveLength(2);
        expect(rows[0].rodzina).toBe(rows[1].rodzina);
        const old = rows.find((r) => r.token_hash === hash(session.refreshToken));
        const fresh = rows.find((r) => r.token_hash === hash(rotated.body.refreshToken));
        expect(old.uzyty).not.toBeNull();
        expect(fresh.uzyty).toBeNull();
    });
});
