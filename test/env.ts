// Zmienne środowiskowe serwera w testach (nadpisują .env - testy nie używają prawdziwej bazy ani sekretów)
export const DEV_PASSWORD = "DevAccount1!";
export const SEED_PASSWORD = "Password1!"; // hasło użytkowników z db/seedData.ts
export const TEST_GYM = "Ścianka Testowa"; // dodawana w globalSetup skryptem db:add-gym

export const testEnv = (dbPort: number): Record<string, string> => ({
    NODE_ENV: "test",
    DB_HOST: "127.0.0.1",
    DB_PORT: String(dbPort),
    DB_USER: "postgres",
    DB_PASSWORD: "postgres",
    DB_NAME: "postgres",
    DB_POOL_MAX: "4",
    JWT_ACCESS_SECRET: "test-access-secret",
    JWT_REFRESH_SECRET: "test-refresh-secret",
    DEV_ACCOUNT_PASSWORD: DEV_PASSWORD,
    // Limity żądań wyłączone w zwykłych testach (wiele logowań z jednego adresu); osobno: rateLimit.test.ts
    RATE_LIMIT_API: "100000",
    RATE_LIMIT_AUTH: "100000",
    RATE_LIMIT_LOGIN_ACCOUNT: "100000",
    RATE_LIMIT_RESET_EMAIL: "100000",
    RATE_LIMIT_REGISTER: "100000",
    SMTP_HOST: "localhost",
});
