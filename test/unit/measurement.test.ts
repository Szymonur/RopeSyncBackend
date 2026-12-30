import { describe, expect, it } from "vitest";
import { parseMeasurement } from "../../utils/measurement.js";

const valid = () => ({
    id_sesji: "0a1b2c3d-1767633600000",
    id_urzadzenia: "0a1b2c3d",
    start_pomiaru: "2027-01-05T17:20:00Z",
    koniec_pomiaru: "2027-01-05T17:26:52Z",
    max_wysokosc: 14.6,
    min_wysokosc: -0.1,
    max_sila: 3120,
    liczba_zdarzen: 2,
    utracone_proc: 1.5,
    oprogramowanie: "2.1.0",
});

describe("parseMeasurement (podsumowanie sesji z urządzenia)", () => {
    it("poprawny pomiar i pomiar bez czujników (wartości null)", () => {
        expect(parseMeasurement(valid())).toMatchObject({ id_sesji: valid().id_sesji, max_sila: 3120 });
        const bare = { ...valid(), max_wysokosc: null, min_wysokosc: null, max_sila: null, utracone_proc: null };
        expect(typeof parseMeasurement(bare)).toBe("object");
    });

    it.each([
        ["brak id_sesji", { id_sesji: "" }],
        ["za długie id_sesji", { id_sesji: "x".repeat(65) }],
        ["zła data", { start_pomiaru: "dzisiaj" }],
        ["koniec przed startem", { koniec_pomiaru: "2027-01-05T17:00:00Z" }],
        ["max < min wysokości", { max_wysokosc: -1, min_wysokosc: 2 }],
        ["ujemna siła", { max_sila: -10 }],
        ["utracone > 100%", { utracone_proc: 150 }],
    ])("odrzuca: %s", (_name, patch) => {
        expect(parseMeasurement({ ...valid(), ...patch })).toBeTypeOf("string");
    });

    it("nie-obiekt", () => {
        expect(parseMeasurement(null)).toBeTypeOf("string");
        expect(parseMeasurement("{}")).toBeTypeOf("string");
    });
});
