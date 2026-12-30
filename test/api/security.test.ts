import jwt from "jsonwebtoken";
import { beforeAll, describe, expect, it } from "vitest";
import { api, auth, login, type Session } from "../helpers.js";

let session: Session;
beforeAll(async () => {
    session = await login("szymon_climber");
});

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("tokeny JWT", () => {
    it("token bez podpisu (alg: none) jest odrzucany", async () => {
        const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
        const payload = Buffer.from(JSON.stringify({ id: 1, username: "szymon_climber" })).toString("base64url");
        expect((await api().get("/users/me").set(bearer(`${header}.${payload}.`))).status).toBe(403);
    });

    it("token podpisany innym kluczem (np. sekretem refresh) nie działa jako access token", async () => {
        const forged = jwt.sign({ id: 1, username: "szymon_climber" }, "zgadniety-sekret");
        expect((await api().get("/users/me").set(bearer(forged))).status).toBe(403);
        expect((await api().get("/users/me").set(bearer(session.refreshToken))).status).toBe(403);
    });

    it("wygasły token jest odrzucany", async () => {
        const expired = jwt.sign({ id: 1, username: "szymon_climber" }, process.env.JWT_ACCESS_SECRET as string, { expiresIn: -10 });
        expect((await api().get("/users/me").set(bearer(expired))).status).toBe(403);
    });

    it("zły format nagłówka -> 401, bez tokenu nie ma żadnego obejścia logowania", async () => {
        expect((await api().get("/users/me").set("Authorization", session.accessToken)).status).toBe(401);
        expect((await api().get("/users/me").set("Authorization", "Basic abc")).status).toBe(401);
        expect((await api().get("/ascents")).status).toBe(401);
    });
});

describe("dane wejściowe", () => {
    it("próba wstrzyknięcia SQL w wyszukiwaniu jest zwykłym tekstem", async () => {
        for (const path of ["/regions/search", "/sectors/search", "/rocks/search", "/routes/search"]) {
            const res = await api().get(path).query({ query: "' OR 1=1; DROP TABLE Drogi; --" }).set(auth(session));
            expect(res.status, path).toBe(200);
            expect(Object.values(res.body)[0], path).toEqual([]);
        }
        const users = await api().get("/users").query({ q: "' OR '1'='1" }).set(auth(session));
        expect(users.status).toBe(200);
        expect(users.body.users ?? []).toEqual([]);
        // Tabela nadal istnieje
        expect((await api().get("/routes/search").query({ query: "a" }).set(auth(session))).body.routes.length).toBeGreaterThan(0);
    });

    it("znaki specjalne LIKE (%, _) nie zamieniają wyszukiwania w \"pokaż wszystko\"", async () => {
        const all = await api().get("/routes/search").query({ query: "%" }).set(auth(session));
        expect(all.status).toBe(200);
        expect(all.body.routes).toEqual([]);
        const underscore = await api().get("/regions/search").query({ query: "_" }).set(auth(session));
        expect(underscore.body.regions).toEqual([]);
    });

    it("bardzo długa fraza jest obcinana, a wyniki ograniczone", async () => {
        const res = await api().get("/routes/search").query({ query: "a".repeat(5000) }).set(auth(session));
        expect(res.status).toBe(200);
        const many = await api().get("/routes/search").query({ query: "a" }).set(auth(session));
        expect(many.body.routes.length).toBeLessThanOrEqual(50);
    });

    it("nieprawidłowe identyfikatory i parametry -> 400, nie błąd serwera", async () => {
        for (const path of ["/regions/abc", "/sectors/1;DROP", "/rocks/-1", "/users/1e9"]) {
            expect((await api().get(path).set(auth(session))).status, path).toBe(400);
        }
        expect((await api().get("/routes").query("id_sektoru=abc").set(auth(session))).status).toBe(400);
        // Powtórzony parametr (tablica) jest pomijany jak brak filtra - bez błędu bazy
        expect((await api().get("/routes").query("id_sektoru=1&id_sektoru=2").set(auth(session))).status).toBe(200);
        expect((await api().get("/routes").query("nazwa_drogi[x]=1").set(auth(session))).status).toBe(200);
        // Tablica zamiast frazy = brak frazy -> 400 z walidacji, nie wyjątek
        expect((await api().get("/users").query("q[]=a&q[]=b").set(auth(session))).status).toBe(400);
    });

    it("za duże żądanie -> 413, niepoprawny JSON -> 400", async () => {
        const big = await api().post("/auth/login").send({ username: "x", password: "y".repeat(20_000) });
        expect(big.status).toBe(413);
        const broken = await api().post("/auth/login").set("Content-Type", "application/json").send('{"username":');
        expect(broken.status).toBe(400);
        expect(JSON.stringify(broken.body)).not.toMatch(/at .*\.ts|stack/i);
    });

    it("bardzo długie hasło przy logowaniu nie jest liczone (401 od razu)", async () => {
        expect((await api().post("/auth/login").send({ username: "szymon_climber", password: "x".repeat(129) })).status).toBe(401);
        expect((await api().post("/auth/login").send({ username: ["szymon_climber"], password: "Password1!" })).status).toBe(400);
    });
});

describe("nagłówki i dokumentacja", () => {
    it("nagłówki bezpieczeństwa (helmet), bez X-Powered-By", async () => {
        const res = await api().get("/health");
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
        expect(res.headers["strict-transport-security"]).toBeTruthy();
        expect(res.headers["x-powered-by"]).toBeUndefined();
    });

    it("limity żądań są ogłaszane w nagłówkach (RateLimit)", async () => {
        const res = await api().get("/health");
        expect(res.headers["ratelimit-policy"] ?? res.headers["ratelimit"]).toBeTruthy();
    });

    it("dokumentacja API dostępna poza produkcją", async () => {
        expect((await api().get("/api-docs/")).status).toBe(200);
    });
});
