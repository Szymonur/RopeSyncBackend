// Raz na całe uruchomienie testów: PostgreSQL w pamięci (PGlite) wystawiony na porcie TCP, żeby
// backend łączył się z nim zwykłym sterownikiem `pg`, tak jak z prawdziwą bazą.
// Schemat bazowy -> migracje -> seed (db/seedData.ts, ten sam co w środowisku deweloperskim).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import { createServer } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { TestProject } from "vitest/node";
import { TEST_GYM, testEnv } from "./env.js";

declare module "vitest" {
    export interface ProvidedContext {
        dbPort: number;
        // Koniec seeda (ms) - synchronizacja różnicowa ma 5 s zakładki, testy delty czekają, aż minie
        seedDoneAt: number;
    }
}

const freePort = () =>
    new Promise<number>((resolve, reject) => {
        const srv = createServer();
        srv.listen(0, "127.0.0.1", () => {
            const { port } = srv.address() as { port: number };
            srv.close(() => resolve(port));
        });
        srv.on("error", reject);
    });

export default async function setup(project: TestProject) {
    const db = await PGlite.create();
    await db.exec(fs.readFileSync("db/schema.postgres.sql", "utf8"));

    const port = await freePort();
    // PGlite wykonuje zapytania po kolei - testy też idą po kolei, więc połączenia się nie przeplatają
    const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 50 });
    await server.start();

    // Migracje + seed w osobnym procesie (seed kończy się zamknięciem puli połączeń).
    // Asynchronicznie: serwer bazy działa w TYM procesie i musi odpowiadać w trakcie seeda.
    try {
        const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "db/seedData.ts"], {
            env: { ...process.env, ...testEnv(port) },
            maxBuffer: 16 * 1024 * 1024,
        });
        if (process.env.TEST_VERBOSE) console.log(stdout);
        if (!stdout.includes("SUKCES")) throw new Error(`Seed nie zakończył się sukcesem:\n${stdout}`);
        // Sztuczna ścianka (skrypt administratora db:add-gym) - do testów dróg na ściance
        await promisify(execFile)(process.execPath, ["--import", "tsx", "db/addGym.ts", TEST_GYM, "Polska", "52.38", "16.92"], {
            env: { ...process.env, ...testEnv(port) },
        });
    } catch (error) {
        await server.stop();
        await db.close();
        const e = error as { stderr?: string; message: string };
        throw new Error(`Seed bazy testowej nie powiódł się: ${e.stderr || e.message}`);
    }

    project.provide("dbPort", port);
    project.provide("seedDoneAt", Date.now());

    return async () => {
        await server.stop();
        await db.close();
    };
}
