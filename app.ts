// Aplikacja Express bez nasłuchu na porcie - używają jej serwer (index.ts) i testy (test/).
import express, { NextFunction, Request, Response } from "express";

import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import swaggerJsdoc from "swagger-jsdoc";
import swaggerUi from "swagger-ui-express";

import "dotenv/config";
import pool from "./db/db.js";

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

const app = express();
// CORS dotyczy tylko wersji webowej (aplikacja mobilna nie podlega CORS). CORS_ORIGINS: lista adresów
// po przecinku, np. "https://ropesync.pl,http://localhost:8081"; bez zmiennej - dowolne źródło (rozwój lokalny).
const corsOrigins = (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
app.use(cors(corsOrigins.length > 0 ? { origin: corsOrigins } : undefined));

app.use(helmet());

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes window
    // limit 100 requests from IP in 15 minutes (testy podnoszą go przez AUTH_RATE_LIMIT_MAX)
    max: Number(process.env.AUTH_RATE_LIMIT_MAX) || 100,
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

export default app;
