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
    AUTH_RATE_LIMIT_MAX: "10000",
    SMTP_HOST: "localhost",
});
