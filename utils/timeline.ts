// Walidacja Przejscia.timeline_data w formacie v2 (dane z urządzenia RopeSync).
// Opis formatu: docs/timeline-format.md. Starsze formaty nie są obsługiwane.

export const TIMELINE_EVENT_TYPES = ["clip", "fall", "block", "shortRope"] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

// Zdarzenia, po których przejście nie może być w stylu OS / Flash / RP (obciążenie liny)
export const ROPE_LOADING_EVENTS: TimelineEventType[] = ["fall", "block"];
export const CLEAN_STYLES = ["OS", "Flash", "RP"];

const MAX_EVENTS = 2000;
const MAX_PROFILE_POINTS = 4 * 3600; // 4 h przy 1 Hz
const MAX_DURATION_S = 24 * 3600;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isOptNum = (v: unknown, min: number, max: number) =>
    v === undefined || v === null || (isNum(v) && v >= min && v <= max);

export interface TimelineV2 {
    version: 2;
    source: "device" | "simulation";
    sessionUid: string;
    startTime: string;
    durationS: number;
    routeLengthM: number | null;
    maxForceN: number | null;
    anchor: { tS: number; heightM: number } | null;
    events: {
        type: TimelineEventType;
        tStartS: number;
        tEndS: number;
        heightM?: number | null;
        peakForceN?: number | null;
        fallDistanceM?: number | null;
        confidence?: number | null;
    }[];
    profile?: [number, number][];
}

// Brak timeline'u (przejście dodane ręcznie): null, undefined albo pusty obiekt
export const isEmptyTimeline = (value: unknown): boolean =>
    value === null ||
    value === undefined ||
    (typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0);

// Zwraca opis pierwszego błędu albo null, gdy dane są poprawne
export const validateTimeline = (value: unknown): string | null => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return "timeline_data musi być obiektem";
    const t = value as Record<string, unknown>;

    if (t.version !== 2) return "Nieobsługiwana wersja timeline_data (wymagana 2)";
    if (t.source !== "device" && t.source !== "simulation") return "source: 'device' albo 'simulation'";
    if (typeof t.sessionUid !== "string" || t.sessionUid.length === 0 || t.sessionUid.length > 64) return "Nieprawidłowe sessionUid";
    if (typeof t.startTime !== "string" || Number.isNaN(Date.parse(t.startTime))) return "startTime musi być datą ISO 8601";
    if (!isNum(t.durationS) || t.durationS < 0 || t.durationS > MAX_DURATION_S) return "Nieprawidłowe durationS";
    if (!isOptNum(t.routeLengthM, -50, 500)) return "Nieprawidłowe routeLengthM";
    if (!isOptNum(t.maxForceN, 0, 50000)) return "Nieprawidłowe maxForceN";

    if (t.anchor !== null && t.anchor !== undefined) {
        const a = t.anchor as Record<string, unknown>;
        if (typeof a !== "object" || !isNum(a.tS) || !isNum(a.heightM)) return "Nieprawidłowe anchor";
    }

    if (!Array.isArray(t.events) || t.events.length > MAX_EVENTS) return "events musi być tablicą (maks. 2000)";
    for (let i = 0; i < t.events.length; i++) {
        const e = t.events[i] as Record<string, unknown>;
        if (typeof e !== "object" || e === null) return `events[${i}]: nieprawidłowe zdarzenie`;
        if (!TIMELINE_EVENT_TYPES.includes(e.type as TimelineEventType)) return `events[${i}]: nieznany typ zdarzenia`;
        if (!isNum(e.tStartS) || !isNum(e.tEndS) || e.tStartS < 0 || e.tEndS < e.tStartS) return `events[${i}]: nieprawidłowy czas`;
        if (!isOptNum(e.heightM, -50, 500)) return `events[${i}]: nieprawidłowe heightM`;
        if (!isOptNum(e.peakForceN, 0, 50000)) return `events[${i}]: nieprawidłowe peakForceN`;
        if (!isOptNum(e.fallDistanceM, -50, 500)) return `events[${i}]: nieprawidłowe fallDistanceM`;
        if (!isOptNum(e.confidence, 0, 1)) return `events[${i}]: nieprawidłowe confidence`;
    }

    if (t.profile !== undefined) {
        if (!Array.isArray(t.profile) || t.profile.length > MAX_PROFILE_POINTS) return "profile musi być tablicą";
        for (const p of t.profile) {
            if (!Array.isArray(p) || p.length !== 2 || !isNum(p[0]) || !isNum(p[1])) return "profile: punkty [t_s, h_m]";
        }
    }
    return null;
};

// Styl przejścia musi zgadzać się z wykrytymi zdarzeniami: odpadnięcie lub blok wyklucza OS, Flash i RP
export const styleConflictsWithTimeline = (style: string, timeline: TimelineV2): boolean =>
    CLEAN_STYLES.includes(style) && timeline.events.some((e) => ROPE_LOADING_EVENTS.includes(e.type));
