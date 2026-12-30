import { describe, expect, it } from "vitest";
import { isEmptyTimeline, styleConflictsWithTimeline, validateTimeline, type TimelineV2 } from "../../utils/timeline.js";

const valid = (): TimelineV2 => ({
    version: 2,
    source: "device",
    sessionUid: "0a1b2c3d",
    startTime: "2027-01-05T17:20:00Z",
    durationS: 412.5,
    routeLengthM: 14.6,
    maxForceN: 3120,
    anchor: { tS: 301.2, heightM: 14.6 },
    events: [
        { type: "clip", tStartS: 25.1, tEndS: 26.4, heightM: 2.5, peakForceN: 110, confidence: 0.91 },
        { type: "fall", tStartS: 140, tEndS: 142.3, heightM: 8.2, peakForceN: 3120, fallDistanceM: 3.4 },
    ],
    profile: [
        [0, 0],
        [1, 0.3],
    ],
});

describe("validateTimeline (format v2)", () => {
    it("poprawny przebieg, także bez czujników (pola null) i bez profilu", () => {
        expect(validateTimeline(valid())).toBeNull();
        const noSensors = { ...valid(), routeLengthM: null, maxForceN: null, anchor: null, profile: undefined };
        noSensors.events = [{ type: "block", tStartS: 150, tEndS: 170, heightM: null, peakForceN: null }];
        expect(validateTimeline(noSensors)).toBeNull();
    });

    it.each([
        ["inna wersja", { version: 1 }],
        ["nieznane źródło", { source: "telefon" }],
        ["puste sessionUid", { sessionUid: "" }],
        ["data nie ISO", { startTime: "piątek" }],
        ["ujemny czas trwania", { durationS: -1 }],
        ["siła poza zakresem", { maxForceN: 60000 }],
        ["zły anchor", { anchor: { tS: "x", heightM: 1 } }],
        ["events nie tablica", { events: {} }],
        ["zły profil", { profile: [[1, 2, 3]] }],
    ])("odrzuca: %s", (_name, patch) => {
        expect(validateTimeline({ ...valid(), ...patch })).toBeTypeOf("string");
    });

    it.each([
        ["nieznany typ", { type: "dyno" }],
        ["koniec przed początkiem", { tStartS: 10, tEndS: 5 }],
        ["ujemny start", { tStartS: -1 }],
        ["pewność > 1", { confidence: 1.5 }],
        ["ujemna siła", { peakForceN: -1 }],
    ])("odrzuca zdarzenie: %s", (_name, patch) => {
        const t = valid();
        t.events = [{ ...t.events[0], ...patch } as TimelineV2["events"][number]];
        expect(validateTimeline(t)).toMatch(/^events\[0\]/);
    });

    it("stary format (sprzed v2) nie przechodzi", () => {
        expect(validateTimeline({ maxHeight: 12, belayRate: 3, events: [] })).toBeTypeOf("string");
        expect(validateTimeline(null)).toBeTypeOf("string");
        expect(validateTimeline([])).toBeTypeOf("string");
    });
});

describe("isEmptyTimeline / styleConflictsWithTimeline", () => {
    it("brak przebiegu: null, undefined, {}", () => {
        expect(isEmptyTimeline(null)).toBe(true);
        expect(isEmptyTimeline(undefined)).toBe(true);
        expect(isEmptyTimeline({})).toBe(true);
        expect(isEmptyTimeline(valid())).toBe(false);
    });

    it("odpadnięcie lub blok wyklucza OS/Flash/RP, wpinki nie", () => {
        const withFall = valid();
        for (const style of ["OS", "Flash", "RP"]) expect(styleConflictsWithTimeline(style, withFall)).toBe(true);
        for (const style of ["AF", "TR"]) expect(styleConflictsWithTimeline(style, withFall)).toBe(false);
        const onlyClips = { ...valid(), events: [valid().events[0]] };
        expect(styleConflictsWithTimeline("OS", onlyClips)).toBe(false);
        const withBlock = { ...valid(), events: [{ type: "block" as const, tStartS: 1, tEndS: 2 }] };
        expect(styleConflictsWithTimeline("RP", withBlock)).toBe(true);
    });
});
