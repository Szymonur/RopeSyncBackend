// Konfiguracja produkcyjna: dokumentacja API ukryta, CORS tylko z listy. Aplikacja importowana po ustawieniu zmiennych.
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";

let app: Express;
beforeAll(async () => {
    process.env.NODE_ENV = "production";
    process.env.CORS_ORIGINS = "https://ropesync.example";
    delete process.env.API_DOCS;
    app = (await import("../../app.js")).default;
});

describe("tryb produkcyjny", () => {
    it("dokumentacja API niedostępna", async () => {
        expect((await request(app).get("/api-docs/")).status).toBe(404);
    });

    it("CORS: dozwolone tylko źródła z CORS_ORIGINS", async () => {
        const allowed = await request(app).get("/health").set("Origin", "https://ropesync.example");
        expect(allowed.headers["access-control-allow-origin"]).toBe("https://ropesync.example");
        const other = await request(app).get("/health").set("Origin", "https://zla-strona.example");
        expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    });
});
