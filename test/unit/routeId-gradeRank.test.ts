import { describe, expect, it } from "vitest";
import { normalizeName, routeIdFor } from "../../utils/routeId.js";
import { gradeRank, pickHardest } from "../../utils/gradeRank.js";

describe("routeIdFor - deterministyczne ID drogi (to samo liczy aplikacja offline)", () => {
    it("format UUID v4 i stała wartość (wspólny wektor testowy z aplikacją)", () => {
        const id = routeIdFor("Karma Dębiec", "Żółta przewieszka");
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(id).toBe("9790c6ce-a91c-4892-8f26-c75208ed23f8");
    });

    it("niewrażliwe na zbędne spacje, wrażliwe na nazwę skały", () => {
        expect(normalizeName("  Lewa   rysa ")).toBe("Lewa rysa");
        expect(routeIdFor(" Krzywa  Turnia", "Lewa  rysa ")).toBe(routeIdFor("Krzywa Turnia", "Lewa rysa"));
        expect(routeIdFor("Krzywa Turnia", "Lewa rysa")).not.toBe(routeIdFor("Sukiennice", "Lewa rysa"));
    });
});

describe("gradeRank - kolejność wycen", () => {
    it("skala Kurtyki, także VI.10 i wyceny łamane", () => {
        const order = ["IV", "V-", "V", "V+", "VI", "VI+", "VI.1", "VI.1+", "VI.4+/5", "VI.5", "VI.9", "VI.10"];
        for (let i = 1; i < order.length; i++) expect(gradeRank(order[i]), order[i]).toBeGreaterThan(gradeRank(order[i - 1]));
    });

    it("skala francuska", () => {
        const order = ["4a", "5c", "6a", "6a+", "6b", "6b+/6c", "6c", "7a", "8c+", "9a", "9c"];
        for (let i = 1; i < order.length; i++) expect(gradeRank(order[i]), order[i]).toBeGreaterThan(gradeRank(order[i - 1]));
    });

    it("nieznane wyceny = -1, pickHardest je pomija", () => {
        expect(gradeRank(null)).toBe(-1);
        expect(gradeRank("grade")).toBe(-1);
        expect(pickHardest([{ wycena: "grade" }, { wycena: "6a", data: "2027-01-01" }, { wycena: "6a", data: "2027-01-05" }, { wycena: "5c" }])).toEqual({
            wycena: "6a",
            data: "2027-01-05",
        });
        expect(pickHardest([{ wycena: null }])).toBeNull();
    });
});
