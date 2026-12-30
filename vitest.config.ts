import { defineConfig } from "vitest/config";

// Testy backendu: jednostkowe (test/unit) i integracyjne API przez HTTP (test/api).
// Baza: PostgreSQL w pamięci (PGlite) ze schematem, migracjami i seedem - patrz test/globalSetup.ts.
export default defineConfig({
    test: {
        include: ["test/**/*.test.ts"],
        globalSetup: ["test/globalSetup.ts"],
        setupFiles: ["test/setup.ts"],
        // Wszystkie pliki korzystają z jednej bazy - po kolei, bez równoległości
        fileParallelism: false,
        testTimeout: 20_000,
        hookTimeout: 180_000,
    },
});
