import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pool from "./db.js";

const __filename = fileURLToPath(import.meta.url);
// Pliki .sql nie trafiają do dist/ - przy starcie z kompilatu szukamy ich względem katalogu projektu
const localMigrationsDir = path.join(path.dirname(__filename), "migrations");
const migrationsDir = fs.existsSync(localMigrationsDir)
    ? localMigrationsDir
    : path.join(process.cwd(), "db", "migrations");

// Wykonuje po kolei pliki db/migrations/NNN_*.sql, których nie ma jeszcze w schema_migrations.
// Każda migracja idzie w osobnej transakcji razem z wpisem o jej wykonaniu.
// ZASADA: nie edytuj wdrożonej migracji - dopisz kolejny plik z wyższym numerem.
export const runMigrations = async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            name TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `);

    const appliedResult = await pool.query("SELECT name FROM schema_migrations");
    const applied = new Set<string>(appliedResult.rows.map((row) => row.name));

    const files = fs
        .readdirSync(migrationsDir)
        .filter((file) => file.endsWith(".sql"))
        .sort();

    for (const file of files) {
        if (applied.has(file)) continue;

        const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            await client.query(sql);
            await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
            await client.query("COMMIT");
            console.log(`Migration applied: ${file}`);
        } catch (error) {
            await client.query("ROLLBACK").catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    }
};

// Uruchomienie z linii poleceń: npm run db:migrate
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    runMigrations()
        .then(() => pool.end())
        .then(() => console.log("Migrations up to date."))
        .catch((error) => {
            console.error("Migration failed:", error);
            process.exit(1);
        });
}
