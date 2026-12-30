import { describe, expect, it } from "vitest";
import { checkConfig, likePattern, MAX_SEARCH_LENGTH, trustProxySetting } from "../../utils/security.js";

const strong = "x".repeat(32);

describe("checkConfig - kontrola konfiguracji przed startem", () => {
    it("brak sekretów albo ten sam sekret dla obu tokenów -> serwer nie wstaje", () => {
        expect(checkConfig({}).errors).toHaveLength(2);
        expect(checkConfig({ JWT_ACCESS_SECRET: strong, JWT_REFRESH_SECRET: strong }).errors[0]).toMatch(/różne/);
    });

    it("produkcja: krótki sekret to błąd, brak CORS_ORIGINS i TRUST_PROXY - ostrzeżenia", () => {
        const prod = checkConfig({ NODE_ENV: "production", JWT_ACCESS_SECRET: "krotki", JWT_REFRESH_SECRET: strong + "y" });
        expect(prod.errors).toHaveLength(1);
        expect(prod.warnings.join(" ")).toMatch(/CORS_ORIGINS/);
        expect(prod.warnings.join(" ")).toMatch(/TRUST_PROXY/);
        const dev = checkConfig({ NODE_ENV: "development", JWT_ACCESS_SECRET: "krotki", JWT_REFRESH_SECRET: strong });
        expect(dev.errors).toHaveLength(0);
        expect(dev.warnings).toHaveLength(1);
    });

    it("poprawna konfiguracja produkcyjna", () => {
        const ok = checkConfig({
            NODE_ENV: "production",
            JWT_ACCESS_SECRET: strong,
            JWT_REFRESH_SECRET: strong + "y",
            CORS_ORIGINS: "https://ropesync.example",
            TRUST_PROXY: "1",
        });
        expect(ok).toEqual({ errors: [], warnings: [] });
    });
});

describe("likePattern / trustProxySetting", () => {
    it("escapuje znaki specjalne LIKE i obcina frazę", () => {
        expect(likePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
        expect(likePattern("x".repeat(500))).toHaveLength(MAX_SEARCH_LENGTH + 2);
    });

    it("TRUST_PROXY: liczba przeskoków albo true", () => {
        expect(trustProxySetting(undefined)).toBe(false);
        expect(trustProxySetting("1")).toBe(1);
        expect(trustProxySetting("true")).toBe(true);
        expect(trustProxySetting("cokolwiek")).toBe(false);
    });
});
