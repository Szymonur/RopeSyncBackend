import { describe, expect, it, vi } from "vitest";
import { api, auth, login, loginDeveloper, unique } from "../helpers.js";
import { SEED_PASSWORD } from "../env.js";

// Mail z linkiem do resetu hasła nie wychodzi - przechwytujemy token, który zostałby wysłany
const sentResetTokens: string[] = [];
vi.mock("../../services/emailService.js", () => ({
    sendEmail: vi.fn(async () => undefined),
    sendResetPasswordEmail: vi.fn(async (_email: string, token: string) => {
        sentResetTokens.push(token);
    }),
}));

const PASSWORD = "Haslo1234!";

// Nowe konto o unikalnym loginie; zwraca odpowiedź serwera i dane, którymi się rejestrowało
const register = async (overrides: Record<string, unknown> = {}) => {
    const username = unique("u").replace(/-/g, "_").slice(0, 30);
    const data = {
        username,
        password: PASSWORD,
        email: `${username}@ropesync.test`,
        firstName: "Test",
        lastName: "Testowy",
        ...overrides,
    };
    const res = await api().post("/auth/register").send(data);
    return Object.assign(res, { sent: data });
};

describe("logowanie", () => {
    it("zwykłe konto: tokeny, dane użytkownika, isDeveloper = false", async () => {
        const res = await api().post("/auth/login").send({ username: "szymon_climber", password: SEED_PASSWORD });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ userId: 1, username: "szymon_climber", isDeveloper: false });
        expect(res.body.accessToken).toBeTypeOf("string");
        expect(res.body.refreshToken).toBeTypeOf("string");
    });

    it("konto deweloperskie (hasło z DEV_ACCOUNT_PASSWORD): isDeveloper także w /users/me", async () => {
        const session = await loginDeveloper();
        expect(session.isDeveloper).toBe(true);
        const me = await api().get("/users/me").set(auth(session));
        expect(me.status).toBe(200);
        expect(me.body.user).toMatchObject({ username: "developer", isDeveloper: true });
    });

    it("złe hasło i nieistniejący login -> 401 z tym samym komunikatem", async () => {
        const wrong = await api().post("/auth/login").send({ username: "szymon_climber", password: "zle-haslo" });
        const missing = await api().post("/auth/login").send({ username: "nie_ma_takiego", password: "zle-haslo" });
        expect(wrong.status).toBe(401);
        expect(missing.status).toBe(401);
        expect(wrong.body.message).toBe(missing.body.message);
    });

    it("brak danych -> 400", async () => {
        expect((await api().post("/auth/login").send({ username: "x" })).status).toBe(400);
    });
});

describe("rejestracja", () => {
    it("nowe konto może się zalogować (licznik ID przesunięty za użytkownikami z seeda)", async () => {
        const res = await register();
        expect(res.status).toBe(201);
        expect(res.body.userId).toBeGreaterThan(3);
    });

    it("zajęty login albo e-mail -> 409", async () => {
        const first = await register();
        expect(first.status).toBe(201);
        expect((await register({ username: first.sent.username })).status).toBe(409);
        expect((await register({ username: "szymon_climber" })).status).toBe(409);
        expect((await register({ email: "szymon@ropesync.test" })).status).toBe(409);
    });

    it("walidacja: login, hasło, e-mail, długość imienia", async () => {
        expect((await register({ username: "a" })).status).toBe(400);
        expect((await register({ username: "zły login" })).status).toBe(400);
        expect((await register({ password: "krotkie" })).status).toBe(400);
        expect((await register({ email: "to-nie-email" })).status).toBe(400);
        expect((await register({ firstName: "x".repeat(61) })).status).toBe(400);
        expect((await register({ lastName: undefined })).status).toBe(400);
    });
});

describe("sesja: odświeżanie i wylogowanie", () => {
    it("refresh token daje nowy access token", async () => {
        const session = await login("kasia_alpinistka");
        const res = await api().post("/auth/refresh").send({ refreshToken: session.refreshToken });
        expect(res.status).toBe(200);
        const me = await api().get("/users/me").set("Authorization", `Bearer ${res.body.accessToken}`);
        expect(me.status).toBe(200);
        expect(me.body.user.username).toBe("kasia_alpinistka");
    });

    it("po wylogowaniu refresh token jest unieważniony", async () => {
        const session = await login("kasia_alpinistka");
        expect((await api().post("/auth/logout").send({ refreshToken: session.refreshToken })).status).toBe(200);
        expect((await api().post("/auth/refresh").send({ refreshToken: session.refreshToken })).status).toBe(403);
    });

    it("dwa logowania w tej samej sekundzie (dwa urządzenia) to dwie niezależne sesje", async () => {
        const [a, b] = await Promise.all([login("michal_crag"), login("michal_crag")]);
        expect(a.refreshToken).not.toBe(b.refreshToken);
        await api().post("/auth/logout").send({ refreshToken: a.refreshToken });
        expect((await api().post("/auth/refresh").send({ refreshToken: a.refreshToken })).status).toBe(403);
        expect((await api().post("/auth/refresh").send({ refreshToken: b.refreshToken })).status).toBe(200);
    });

    it("access token nie działa jako refresh token; brak tokenu -> 401", async () => {
        const session = await login("kasia_alpinistka");
        expect((await api().post("/auth/refresh").send({ refreshToken: session.accessToken })).status).toBe(403);
        expect((await api().post("/auth/refresh").send({})).status).toBe(401);
    });
});

describe("reset hasła", () => {
    it("token z maila zmienia hasło, działa raz i kończy dotychczasowe sesje", async () => {
        const reg = await register();
        expect(reg.status).toBe(201);
        const { username, email } = reg.sent;
        const me = await api().post("/auth/login").send({ username, password: PASSWORD });
        expect(me.status).toBe(200);

        const request = await api().post("/auth/reset-password").send({ email });
        expect(request.status).toBe(200);
        const token = sentResetTokens[sentResetTokens.length - 1];
        expect(token).toBeTypeOf("string");

        const confirm = await api().post("/auth/reset-password/confirm").send({ token, newPassword: "NoweHaslo99!" });
        expect(confirm.status).toBe(200);

        expect((await api().post("/auth/login").send({ username, password: PASSWORD })).status).toBe(401);
        expect((await api().post("/auth/login").send({ username, password: "NoweHaslo99!" })).status).toBe(200);
        // Stary refresh token przestał działać
        expect((await api().post("/auth/refresh").send({ refreshToken: me.body.refreshToken })).status).toBe(403);
        // Token resetu jest jednorazowy
        expect((await api().post("/auth/reset-password/confirm").send({ token, newPassword: "Jeszcze1Inne!" })).status).toBe(400);
    });

    it("nieznany e-mail: ta sama odpowiedź, żaden mail nie wychodzi", async () => {
        const before = sentResetTokens.length;
        const res = await api().post("/auth/reset-password").send({ email: "nikt@ropesync.test" });
        expect(res.status).toBe(200);
        expect(sentResetTokens.length).toBe(before);
    });

    it("zły token -> 400", async () => {
        const res = await api().post("/auth/reset-password/confirm").send({ token: "zly", newPassword: "NoweHaslo99!" });
        expect(res.status).toBe(400);
    });
});
