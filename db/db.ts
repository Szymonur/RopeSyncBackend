import pg from "pg";
import dotenv from "dotenv";

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: parseInt(process.env.DB_PORT || "5432"),
    max: parseInt(process.env.DB_POOL_MAX || "10"),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

// Błąd na bezczynnym połączeniu nie może wywrócić całego procesu
pool.on("error", (err) => {
    console.error("Unexpected PostgreSQL pool error:", err);
});

export const query = (text: string, params?: any[]) => {
    return pool.query(text, params);
};

export default pool;
