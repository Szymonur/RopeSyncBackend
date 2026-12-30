import crypto from "crypto";

// Nazwy porównujemy po normalizacji: bez skrajnych spacji i z pojedynczymi odstępami.
// Ta sama funkcja jest w aplikacji (lib/utils/routeId.ts) - inaczej telefon i serwer policzą różne ID.
export const normalizeName = (value: string): string => value.trim().replace(/\s+/g, " ");

// Deterministyczne ID drogi: SHA-256 z "<nazwa skały>-<nazwa drogi>" w układzie UUID (8-4-4-4-12).
// Telefon offline liczy to samo ID, więc droga dodana bez sieci ma od razu docelowy identyfikator,
// a dwie osoby dodające tę samą drogę na tej samej skale dostają ten sam rekord.
export const routeIdFor = (rockName: string, routeName: string): string => {
    const hash = crypto
        .createHash("sha256")
        .update(`${normalizeName(rockName)}-${normalizeName(routeName)}`)
        .digest("hex");
    return [
        hash.substring(0, 8),
        hash.substring(8, 12),
        "4" + hash.substring(13, 16),
        "8" + hash.substring(17, 20),
        hash.substring(20, 32),
    ].join("-");
};
