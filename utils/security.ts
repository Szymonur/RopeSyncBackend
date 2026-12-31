// Ustawienia bezpieczeństwa wspólne dla serwera i testów.
import type { NextFunction, Request, Response } from "express";

// Fraza wyszukiwania -> wzorzec ILIKE: bez znaków specjalnych LIKE (%, _, \) od użytkownika
// i z limitem długości (długi wzorzec z wieloma % potrafi mocno obciążyć bazę).
export const MAX_SEARCH_LENGTH = 100;
export const likePattern = (phrase: string): string =>
    `%${phrase.slice(0, MAX_SEARCH_LENGTH).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const MIN_SECRET_LENGTH = 32;

// Sprawdzenie konfiguracji przed startem serwera. Zwraca listę błędów (serwer nie wstaje)
// i ostrzeżeń (wstaje, ale warto poprawić). W produkcji (NODE_ENV=production) zasady są ostrzejsze.
export const checkConfig = (env: NodeJS.ProcessEnv): { errors: string[]; warnings: string[] } => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const production = env.NODE_ENV === "production";

    for (const name of ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"]) {
        const value = env[name];
        if (!value) errors.push(`Brak ${name}`);
        else if (value.length < MIN_SECRET_LENGTH) {
            (production ? errors : warnings).push(`${name} ma mniej niż ${MIN_SECRET_LENGTH} znaków`);
        }
    }
    // Ten sam sekret pozwoliłby użyć refresh tokenu (ważnego 30 dni) jako access tokenu
    if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
        errors.push("JWT_ACCESS_SECRET i JWT_REFRESH_SECRET muszą być różne");
    }
    if (production && !env.CORS_ORIGINS) {
        warnings.push("Brak CORS_ORIGINS - wersja webowa przyjmie żądania (także odświeżanie sesji z ciasteczka) z dowolnej strony");
    }
    if (production && !env.TRUST_PROXY) {
        warnings.push("Brak TRUST_PROXY - za reverse proxy (nginx, Caddy) limity żądań widzą wszystkich jako jeden adres");
    }
    return { errors, warnings };
};

// Liczba zaufanych proxy przed serwerem (np. 1 za nginx). Bez tego req.ip to adres proxy.
export const trustProxySetting = (value: string | undefined): number | boolean => {
    if (!value) return false;
    if (value === "true") return true;
    const hops = Number(value);
    return Number.isInteger(hops) && hops >= 0 ? hops : false;
};

// Parametr ścieżki z liczbowym ID (np. /regions/:id): inna wartość -> 400 zamiast błędu bazy (500)
export const requireIntParam = (_req: Request, res: Response, next: NextFunction, value: string) => {
    if (!/^\d{1,9}$/.test(value)) return res.status(400).json({ message: "Nieprawidłowy identyfikator" });
    next();
};
