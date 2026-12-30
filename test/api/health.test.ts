import { describe, expect, it } from "vitest";
import { api } from "../helpers.js";

describe("serwer", () => {
    it("healthcheck łączy się z bazą", async () => {
        const res = await api().get("/health");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ok" });
    });

    it("nieznana trasa -> 404 JSON", async () => {
        const res = await api().get("/nie-ma-takiej");
        expect(res.status).toBe(404);
        expect(res.body.message).toBeTruthy();
    });

    it("chronione trasy wymagają tokenu", async () => {
        for (const path of ["/users/me", "/ascents", "/sync/catalog", "/dictionaries/grades"]) {
            expect((await api().get(path)).status, path).toBe(401);
        }
    });

    it("niepoprawny token -> 403", async () => {
        const res = await api().get("/users/me").set("Authorization", "Bearer nie-token");
        expect([401, 403]).toContain(res.status);
    });
});
