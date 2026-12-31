// Refresh token wersji webowej w ciasteczku HttpOnly (utils/refreshCookie.ts)
import { afterEach, describe, expect, it } from "vitest";
import { api } from "../helpers.js";
import { SEED_PASSWORD } from "../env.js";

const ORIGIN = "http://localhost:8081";

const cookieFrom = (res: { headers: Record<string, unknown> }): string | undefined => {
    const raw = res.headers["set-cookie"];
    const list = Array.isArray(raw) ? (raw as string[]) : typeof raw === "string" ? [raw] : [];
    return list.find((c) => c.startsWith("rs_refresh="));
};
const cookieValue = (setCookie: string) => setCookie.split(";")[0]; // "rs_refresh=..."

const webLogin = () =>
    api()
        .post("/auth/login")
        .set("X-Client", "web")
        .set("Origin", ORIGIN)
        .send({ username: "kasia_alpinistka", password: SEED_PASSWORD });

const webRefresh = (cookie: string | undefined, origin = ORIGIN) => {
    const req = api().post("/auth/refresh").set("X-Client", "web").set("Origin", origin);
    return cookie ? req.set("Cookie", cookie) : req;
};

afterEach(() => {
    delete process.env.CORS_ORIGINS;
});

describe("wersja webowa: refresh token w ciasteczku HttpOnly", () => {
    it("logowanie ustawia ciasteczko HttpOnly, SameSite=Strict, Path=/auth i nie zwraca tokenu w treści", async () => {
        const res = await webLogin();
        expect(res.status).toBe(200);
        expect(res.body.accessToken).toBeTypeOf("string");
        expect(res.body.refreshToken).toBeUndefined();
        const cookie = cookieFrom(res)!;
        expect(cookie).toBeDefined();
        expect(cookie).toMatch(/HttpOnly/i);
        expect(cookie).toMatch(/SameSite=Strict/i);
        expect(cookie).toMatch(/Path=\/auth/);
        expect(cookie).toMatch(/Expires=/);
    });

    it("odświeżanie czyta ciasteczko, rotuje token i zwraca tylko access token", async () => {
        const login = await webLogin();
        const first = cookieValue(cookieFrom(login)!);
        const res = await webRefresh(first);
        expect(res.status).toBe(200);
        expect(res.body.accessToken).toBeTypeOf("string");
        expect(res.body.refreshToken).toBeUndefined();
        const rotated = cookieFrom(res)!;
        expect(cookieValue(rotated)).not.toBe(first);
        const me = await api().get("/users/me").set("Authorization", `Bearer ${res.body.accessToken}`);
        expect(me.status).toBe(200);
    });

    it("bez ciasteczka odświeżanie kończy się 401", async () => {
        expect((await webRefresh(undefined)).status).toBe(401);
    });

    it("token w treści jest ignorowany dla wersji webowej (tylko ciasteczko)", async () => {
        const mobile = await api().post("/auth/login").send({ username: "kasia_alpinistka", password: SEED_PASSWORD });
        const res = await api()
            .post("/auth/refresh")
            .set("X-Client", "web")
            .set("Origin", ORIGIN)
            .send({ refreshToken: mobile.body.refreshToken });
        expect(res.status).toBe(401);
    });

    it("CSRF: odświeżanie z niedozwolonego źródła jest odrzucane", async () => {
        process.env.CORS_ORIGINS = ORIGIN;
        const login = await webLogin();
        const cookie = cookieValue(cookieFrom(login)!);
        expect((await webRefresh(cookie, "https://zla-strona.example")).status).toBe(403);
        // Ten sam token z dozwolonej strony nadal działa (nie został zużyty)
        expect((await webRefresh(cookie, ORIGIN)).status).toBe(200);
    });

    it("wylogowanie unieważnia sesję i usuwa ciasteczko", async () => {
        const login = await webLogin();
        const cookie = cookieValue(cookieFrom(login)!);
        const out = await api().post("/auth/logout").set("X-Client", "web").set("Origin", ORIGIN).set("Cookie", cookie);
        expect(out.status).toBe(200);
        expect(cookieFrom(out)).toMatch(/rs_refresh=;/);
        expect((await webRefresh(cookie)).status).toBe(403);
    });

    it("CORS zezwala na ciasteczka (Access-Control-Allow-Credentials)", async () => {
        const res = await api().options("/auth/refresh").set("Origin", ORIGIN).set("Access-Control-Request-Method", "POST");
        expect(res.headers["access-control-allow-credentials"]).toBe("true");
        expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN);
    });

    it("aplikacja mobilna bez zmian: token w treści, brak ciasteczka", async () => {
        const res = await api().post("/auth/login").send({ username: "kasia_alpinistka", password: SEED_PASSWORD });
        expect(res.body.refreshToken).toBeTypeOf("string");
        expect(cookieFrom(res)).toBeUndefined();
    });
});
