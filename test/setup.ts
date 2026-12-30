// Przed każdym plikiem testów: zmienne środowiskowe wskazujące na bazę testową.
// Musi się wykonać przed importem aplikacji (pula połączeń czyta je przy imporcie db/db.ts).
import { afterAll, inject } from "vitest";
import { testEnv } from "./env.js";

Object.assign(process.env, testEnv(inject("dbPort")));

afterAll(async () => {
    const { default: pool } = await import("../db/db.js");
    await pool.end();
});
