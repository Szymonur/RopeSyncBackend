// Refresh token wersji webowej w ciasteczku HttpOnly (zalecenie OWASP: identyfikatora sesji nie trzymamy
// w localStorage, bo odczyta go każdy skrypt na stronie, np. wstrzyknięty przez XSS).
//
// Aplikacja mobilna dostaje refresh token w treści odpowiedzi i trzyma go w magazynie systemowym (bez zmian).
// Wersja webowa oznacza się nagłówkiem X-Client: web - wtedy serwer:
//   - przy logowaniu i odświeżaniu ustawia ciasteczko i NIE zwraca refresh tokenu w treści,
//   - przy odświeżaniu i wylogowaniu czyta token z ciasteczka.
// Ochrona przed CSRF: SameSite=Strict (przeglądarka nie dołączy ciasteczka do żądania z obcej strony),
// własny nagłówek X-Client (z obcej strony wymaga zgody CORS) i sprawdzenie nagłówka Origin.
import type { Request, Response } from "express";

export const REFRESH_COOKIE = "rs_refresh";
export const REFRESH_COOKIE_PATH = "/auth";

export const isWebClient = (req: Request): boolean => req.get("X-Client") === "web";

// Bez zależności cookie-parser: potrzebujemy jednego ciasteczka
export const readRefreshCookie = (req: Request): string | null => {
    const header = req.headers.cookie;
    if (!header) return null;
    for (const part of header.split(";")) {
        const eq = part.indexOf("=");
        if (eq === -1) continue;
        if (part.slice(0, eq).trim() !== REFRESH_COOKIE) continue;
        const value = part.slice(eq + 1).trim();
        try {
            return value ? decodeURIComponent(value) : null;
        } catch {
            return null;
        }
    }
    return null;
};

// Secure: w produkcji zawsze (tylko HTTPS); lokalnie przez http://localhost przeglądarki i tak traktują
// localhost jako bezpieczny kontekst, ale COOKIE_SECURE=1 pozwala wymusić flagę także poza produkcją
const secureCookie = () => process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "1";

export const setRefreshCookie = (res: Response, token: string, expiresAt: Date) => {
    res.cookie(REFRESH_COOKIE, token, {
        httpOnly: true,
        secure: secureCookie(),
        sameSite: "strict",
        path: REFRESH_COOKIE_PATH,
        expires: expiresAt,
    });
};

export const clearRefreshCookie = (res: Response) => {
    res.clearCookie(REFRESH_COOKIE, {
        httpOnly: true,
        secure: secureCookie(),
        sameSite: "strict",
        path: REFRESH_COOKIE_PATH,
    });
};

// Lista dozwolonych źródeł wersji webowej (ta sama co dla CORS)
export const allowedOrigins = (env: NodeJS.ProcessEnv = process.env): string[] =>
    (env.CORS_ORIGINS ?? "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);

// Żądanie z ciasteczkiem musi pochodzić z dozwolonej strony. Bez CORS_ORIGINS (rozwój lokalny)
// akceptujemy każde źródło - checkConfig ostrzega o tym w produkcji.
export const originAllowed = (req: Request): boolean => {
    const origins = allowedOrigins();
    if (origins.length === 0) return true;
    const origin = req.get("Origin");
    return typeof origin === "string" && origins.includes(origin);
};
