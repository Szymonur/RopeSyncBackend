// Podsumowanie sesji pomiarowej z urządzenia (tabela Pomiary_wyciagow), wysyłane razem z przejściem.

export interface Measurement {
    id_sesji: string; // unikalne globalnie: "<id urządzenia>:<uid sesji>"
    id_urzadzenia: string | null;
    start_pomiaru: string; // ISO 8601
    koniec_pomiaru: string; // ISO 8601
    max_wysokosc: number | null; // [m]
    min_wysokosc: number | null; // [m]
    max_sila: number | null; // [N]
    liczba_zdarzen: number;
    utracone_proc: number | null; // [%] pakietów, które nie doszły od wspinacza
    oprogramowanie: string | null;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const optNum = (v: unknown, min: number, max: number): number | null | undefined =>
    v === undefined || v === null ? null : isNum(v) && v >= min && v <= max ? v : undefined;
const optText = (v: unknown, max: number): string | null | undefined =>
    v === undefined || v === null ? null : typeof v === "string" && v.length <= max ? v : undefined;

// Zwraca poprawny obiekt albo opis błędu
export const parseMeasurement = (value: unknown): Measurement | string => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return "musi być obiektem";
    const m = value as Record<string, unknown>;

    if (typeof m.id_sesji !== "string" || m.id_sesji.length === 0 || m.id_sesji.length > 64) return "nieprawidłowe id_sesji";
    const start = typeof m.start_pomiaru === "string" ? Date.parse(m.start_pomiaru) : NaN;
    const end = typeof m.koniec_pomiaru === "string" ? Date.parse(m.koniec_pomiaru) : NaN;
    if (Number.isNaN(start) || Number.isNaN(end)) return "start_pomiaru i koniec_pomiaru muszą być datami ISO 8601";
    if (end < start) return "koniec_pomiaru przed start_pomiaru";

    const maxH = optNum(m.max_wysokosc, -50, 500);
    const minH = optNum(m.min_wysokosc, -50, 500);
    const maxF = optNum(m.max_sila, 0, 50000);
    const lost = optNum(m.utracone_proc, 0, 100);
    if (maxH === undefined || minH === undefined || maxF === undefined || lost === undefined) return "nieprawidłowe wartości liczbowe";
    if (maxH !== null && minH !== null && maxH < minH) return "max_wysokosc mniejsza niż min_wysokosc";

    const events = m.liczba_zdarzen ?? 0;
    if (!Number.isInteger(events) || (events as number) < 0) return "nieprawidłowa liczba_zdarzen";

    const device = optText(m.id_urzadzenia, 64);
    const firmware = optText(m.oprogramowanie, 64);
    if (device === undefined || firmware === undefined) return "nieprawidłowe id_urzadzenia lub oprogramowanie";

    return {
        id_sesji: m.id_sesji,
        id_urzadzenia: device,
        start_pomiaru: new Date(start).toISOString(),
        koniec_pomiaru: new Date(end).toISOString(),
        max_wysokosc: maxH,
        min_wysokosc: minH,
        max_sila: maxF,
        liczba_zdarzen: events as number,
        utracone_proc: lost,
        oprogramowanie: firmware,
    };
};
