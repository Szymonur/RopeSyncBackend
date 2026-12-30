import "dotenv/config";
import pool from "./db/db.js";
import { runMigrations } from "./db/migrate.js";

const PORT = process.env.PORT || 8443;

// Bez sekretów JWT serwer podpisywałby tokeny wartością "undefined" - odmawiamy startu
const missingEnv = ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"].filter(
    (name) => !process.env[name],
);
if (missingEnv.length > 0) {
    console.error(`Brak wymaganych zmiennych środowiskowych: ${missingEnv.join(", ")}`);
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
    console.log(`Documentation available at http://localhost:${PORT}/api-docs`);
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
