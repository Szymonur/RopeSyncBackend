// Aplikacja Express bez nasłuchu na porcie - używają jej serwer (index.ts) i testy (test/).
import express, { NextFunction, Request, Response } from "express";

import helmet from "helmet";
import cors from "cors";
import swaggerJsdoc from "swagger-jsdoc";
import swaggerUi from "swagger-ui-express";

import "dotenv/config";
import pool from "./db/db.js";

import { swaggerOptions } from "./config/swagger.js";
import { apiLimiter, authLimiter, loginAccountLimiter, registerLimiter, resetEmailLimiter } from "./utils/rateLimits.js";
import { trustProxySetting } from "./utils/security.js";
import { allowedOrigins } from "./utils/refreshCookie.js";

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

// Za reverse proxy (nginx, Caddy): TRUST_PROXY=1 - inaczej req.ip to adres proxy i limity żądań
// traktowałyby wszystkich użytkowników jak jeden adres
app.set("trust proxy", trustProxySetting(process.env.TRUST_PROXY));

// Nagłówki bezpieczeństwa (m.in. HSTS, X-Content-Type-Options, brak X-Powered-By)
app.use(helmet());

// CORS dotyczy tylko wersji webowej (aplikacja mobilna nie podlega CORS). CORS_ORIGINS: lista adresów
// po przecinku, np. "https://ropesync.pl,http://localhost:8081"; bez zmiennej - dowolne źródło (rozwój lokalny).
// credentials: wersja webowa wysyła ciasteczko z refresh tokenem (utils/refreshCookie.ts). Przy credentials
// nie wolno odpowiadać "*", więc bez listy odbijamy źródło żądania (tylko rozwój lokalny).
const corsOrigins = allowedOrigins();
app.use(cors({ origin: corsOrigins.length > 0 ? corsOrigins : true, credentials: true }));

// Dokumentacja API: w produkcji tylko na życzenie (API_DOCS=1) - nie podpowiada atakującemu tras
if (process.env.NODE_ENV !== "production" || process.env.API_DOCS === "1") {
    const swaggerDocs = swaggerJsdoc(swaggerOptions);
    app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocs));
}

// Limity rozmiaru treści: przejścia niosą timeline z urządzenia, reszta API ma małe żądania
app.use("/ascents", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "10kb" }));

// Limity żądań (utils/rateLimits.ts). Po parsowaniu treści - limit na konto czyta login z body.
app.use(apiLimiter);
app.use("/auth", authLimiter);
app.use("/auth/login", loginAccountLimiter);
app.use("/auth/register", registerLimiter);
app.use("/auth/reset-password", resetEmailLimiter);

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
