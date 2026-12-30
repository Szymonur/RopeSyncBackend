// Limity żądań z niskimi progami (w pozostałych testach są wyłączone). Aplikacja importowana dynamicznie
// PO ustawieniu zmiennych - każdy plik testów ma własną kopię modułów, więc progi dotyczą tylko tego pliku.
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import { SEED_PASSWORD } from "../env.js";

let app: Express;
beforeAll(async () => {
    process.env.RATE_LIMIT_LOGIN_ACCOUNT = "3";
    process.env.RATE_LIMIT_RESET_EMAIL = "2";
    process.env.RATE_LIMIT_REGISTER = "2";
    app = (await import("../../app.js")).default;
});

const loginAs = (username: string, password: string) => request(app).post("/auth/login").send({ username, password });

describe("limity żądań", () => {
    it("po 3 nieudanych logowaniach konto jest chwilowo blokowane - nawet dobre hasło dostaje 429", async () => {
        for (let i = 0; i < 3; i++) expect((await loginAs("kasia_alpinistka", "zle-haslo")).status).toBe(401);
        const blocked = await loginAs("kasia_alpinistka", SEED_PASSWORD);
        expect(blocked.status).toBe(429);
        expect(blocked.body.message).toMatch(/prób logowania/);
        // Wielkość liter i spacje nie omijają blokady
        expect((await loginAs("  KASIA_alpinistka ", SEED_PASSWORD)).status).toBe(429);
        // Inne konto z tego samego adresu działa normalnie
        expect((await loginAs("michal_crag", SEED_PASSWORD)).status).toBe(200);
    });

    it("udane logowania nie zużywają limitu", async () => {
        for (let i = 0; i < 5; i++) expect((await loginAs("szymon_climber", SEED_PASSWORD)).status).toBe(200);
    });

    it("reset hasła: maks. 2 prośby na adres e-mail", async () => {
        const reset = () => request(app).post("/auth/reset-password").send({ email: "nikt-taki@ropesync.test" });
        expect((await reset()).status).toBe(200);
        expect((await reset()).status).toBe(200);
        expect((await reset()).status).toBe(429);
    });

    it("rejestracja: maks. 2 konta z jednego adresu", async () => {
        const register = (n: number) =>
            request(app).post("/auth/register").send({
                username: `rl_${Date.now()}_${n}`,
                password: "Haslo1234!",
                email: `rl_${Date.now()}_${n}@ropesync.test`,
                firstName: "A",
                lastName: "B",
            });
        expect((await register(1)).status).toBe(201);
        expect((await register(2)).status).toBe(201);
        expect((await register(3)).status).toBe(429);
    });
});
