import "dotenv/config";
import pool from "./db/db.js";
import { runMigrations } from "./db/migrate.js";

const PORT = process.env.PORT || 8443;

// Kontrola konfiguracji przed startem (utils/security.ts): bez sekretów JWT serwer podpisywałby tokeny
// wartością "undefined"; ten sam sekret dla obu tokenów pozwoliłby użyć refresh tokenu jako access tokenu
const { checkConfig } = await import("./utils/security.js");
const config = checkConfig(process.env);
for (const warning of config.warnings) console.warn(`UWAGA: ${warning}`);
if (config.errors.length > 0) {
    console.error(`Błędna konfiguracja: ${config.errors.join("; ")}`);
    process.exit(1);
}

const { default: app } = await import("./app.js");

// Migracje bazy przed przyjęciem ruchu - kod i schemat nie mogą się rozjechać
try {
    await runMigrations();
} catch (error) {
    console.error("Nie udało się wykonać migracji bazy danych:", error);
    process.exit(1);
}

const server = app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    if (process.env.NODE_ENV !== "production" || process.env.API_DOCS === "1") {
        console.log(`Documentation available at http://localhost:${PORT}/api-docs`);
    }
});

// Graceful shutdown: dokończ trwające zapytania, zamknij pulę połączeń
const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down...`);
    server.close(() => {
        pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
