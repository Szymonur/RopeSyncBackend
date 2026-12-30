// Limity żądań (ochrona przed zgadywaniem haseł, spamem i prostym DoS).
// Wartości domyślne pasują do aplikacji mobilnej (synchronizacja to kilka-kilkanaście żądań naraz);
// każdą można zmienić zmienną środowiskową. Licznik jest w pamięci procesu - przy kilku instancjach
// serwera trzeba podpiąć wspólny magazyn (np. rate-limit-redis).
import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

const MINUTE = 60 * 1000;
const fromEnv = (name: string, fallback: number) => {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : fallback;
};

const common = {
    standardHeaders: "draft-8" as const,
    legacyHeaders: false,
    message: { message: "Zbyt wiele żądań. Spróbuj ponownie za kilka minut." },
};

const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? "");
const bodyField = (req: Request, field: string) => {
    const value = (req.body as Record<string, unknown> | undefined)?.[field];
    return typeof value === "string" ? value.trim().toLowerCase().slice(0, 254) : "";
};

// Całe API, na adres IP
export const apiLimiter = rateLimit({
    ...common,
    windowMs: 15 * MINUTE,
    limit: fromEnv("RATE_LIMIT_API", 1000),
    keyGenerator: ipKey,
});

// Wszystkie trasy /auth, na adres IP
export const authLimiter = rateLimit({
    ...common,
    windowMs: 15 * MINUTE,
    limit: fromEnv("RATE_LIMIT_AUTH", fromEnv("AUTH_RATE_LIMIT_MAX", 100)),
    keyGenerator: ipKey,
});

// Nieudane logowania na jedno konto (niezależnie od adresu IP) - zgadywanie hasła z wielu adresów.
// Udane logowania się nie liczą.
export const loginAccountLimiter = rateLimit({
    ...common,
    windowMs: 15 * MINUTE,
    limit: fromEnv("RATE_LIMIT_LOGIN_ACCOUNT", 10),
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `login:${bodyField(req, "username")}`,
    message: { message: "Zbyt wiele nieudanych prób logowania na to konto. Spróbuj ponownie za 15 minut." },
});

// Prośby o reset hasła na jeden adres e-mail (żeby nie zasypywać skrzynki mailami)
export const resetEmailLimiter = rateLimit({
    ...common,
    windowMs: 60 * MINUTE,
    limit: fromEnv("RATE_LIMIT_RESET_EMAIL", 5),
    keyGenerator: (req) => `reset:${bodyField(req, "email")}`,
});

// Rejestracje z jednego adresu IP
export const registerLimiter = rateLimit({
    ...common,
    windowMs: 60 * MINUTE,
    limit: fromEnv("RATE_LIMIT_REGISTER", 20),
    keyGenerator: ipKey,
});
