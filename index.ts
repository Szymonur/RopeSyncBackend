import express, { NextFunction, Request, Response } from "express";

import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import swaggerJsdoc from "swagger-jsdoc";
import swaggerUi from "swagger-ui-express";

import "dotenv/config";
import pool from "./db/db.js";
import { runMigrations } from "./db/migrate.js";

import { swaggerOptions } from "./config/swagger.js";

import auth from "./routes/Auth.js";
import users from "./routes/Users.js";
import notifications from "./routes/Notifications.js";
import dictionaries from "./routes/Dictionaries.js";
import ascents from "./routes/Ascents.js";
import routes from "./routes/Routes.js";
import regions from "./routes/Regions.js";
import rocks from "./routes/Rocks.js";
import sectors from "./routes/Sectors.js";
import sync from "./routes/Sync.js";

const PORT = process.env.PORT || 8443;

// Bez sekretów JWT serwer podpisywałby tokeny wartością "undefined" - odmawiamy startu
const missingEnv = ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"].filter(
    (name) => !process.env[name],
);
if (missingEnv.length > 0) {
    console.error(`Brak wymaganych zmiennych środowiskowych: ${missingEnv.join(", ")}`);
    process.exit(1);
}

const app = express();
app.use(cors());

app.use(helmet());

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes window
    max: 100, // limit 100 requests from IP in 15 minutes
    message: "Too many requests from your IP, try again later.",
});

const swaggerDocs = swaggerJsdoc(swaggerOptions);
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocs));

// Limiter applied to auth routes
app.use("/auth/login", limiter);
app.use("/auth/register", limiter);
app.use("/auth/reset-password", limiter);
app.use("/auth/refresh", limiter);
app.use("/auth/logout", limiter);

// Przejścia niosą timeline z urządzenia - potrzebują większego limitu niż reszta API
app.use("/ascents", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "10kb" }));

// Prosty healthcheck (bez autoryzacji) - sprawdza też połączenie z bazą
app.get("/health", async (_req: Request, res: Response) => {
    try {
        await pool.query("SELECT 1");
        res.json({ status: "ok" });
    } catch {
        res.status(503).json({ status: "db_unavailable" });
    }
});

app.use("/auth", auth);
app.use("/users", users);
app.use("/notifications", notifications);
app.use("/dictionaries", dictionaries); // For /styles
app.use("/ascents", ascents);
app.use("/routes", routes);
app.use("/regions", regions);
app.use("/sectors", sectors);
app.use("/rocks", rocks);
app.use("/sync", sync);

// Nieznana trasa
app.use((_req: Request, res: Response) => {
    res.status(404).json({ message: "Nie znaleziono zasobu" });
});

// Centralna obsługa błędów (m.in. za duże body, niepoprawny JSON)
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status =
        Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
            ? err.status
            : 500;
    if (status >= 500) {
        console.error("Unhandled error:", err);
    }
    res.status(status).json({
        message: status >= 500 ? "Błąd serwera" : "Nieprawidłowe żądanie",
    });
});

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
