import { Options } from "swagger-jsdoc";

const PORT = process.env.PORT;

export const swaggerOptions: Options = {
    definition: {
        openapi: "3.0.0",
        info: {
            title: "RopeSync API",
            version: "1.0.0",
            description: "Dokumentacja API dla aplikacji RopeSync (Backend)",
        },
        components: {
            securitySchemes: {
                bearerAuth: {
                    type: "http",
                    scheme: "bearer",
                    bearerFormat: "JWT",
                },
            },
            schemas: {
                User: {
                    type: "object",
                    properties: {
                        id: { type: "integer" },
                        username: { type: "string" },
                        email: { type: "string" },
                        firstName: { type: "string" },
                        lastName: { type: "string" },
                        isDeveloper: { type: "boolean" },
                    },
                },
                Ascent: {
                    type: "object",
                    properties: {
                        id_przejscia: { type: "string" },
                        data: { type: "string", format: "date" },
                        notatka: { type: "string" },
                        timeline_data: { type: "object" },
                        id_uzytkownika: { type: "integer" },
                        nazwa_stylu: { type: "string" },
                        id_drogi: { type: "integer" },
                        wycena: { type: "string" },
                        nazwa_drogi: { type: "string" },
                        typ_drogi: { type: "string" },
                        username: { type: "string" },
                        pomiar: { $ref: "#/components/schemas/Measurement", nullable: true },
                    },
                },
                TimelineEvent: {
                    type: "object",
                    required: ["type", "tStartS", "tEndS"],
                    properties: {
                        type: { type: "string", enum: ["clip", "fall", "block", "shortRope"] },
                        tStartS: { type: "number", description: "s od startu sesji" },
                        tEndS: { type: "number" },
                        heightM: { type: "number", nullable: true, description: "wysokość tuż przed zdarzeniem [m]" },
                        peakForceN: { type: "number", nullable: true, description: "maks. siła w zdarzeniu [N]" },
                        fallDistanceM: { type: "number", nullable: true, description: "tylko fall: spadek wysokości [m]" },
                        confidence: { type: "number", nullable: true, minimum: 0, maximum: 1 },
                    },
                },
                TimelineV2: {
                    type: "object",
                    description: "Przebieg przejścia z urządzenia RopeSync (Heightline). Opis: docs/timeline-format.md",
                    required: ["version", "source", "sessionUid", "startTime", "durationS", "events"],
                    properties: {
                        version: { type: "integer", enum: [2] },
                        source: { type: "string", enum: ["device", "simulation"] },
                        sessionUid: { type: "string" },
                        startTime: { type: "string", format: "date-time" },
                        durationS: { type: "number" },
                        routeLengthM: { type: "number", nullable: true, description: "maks. wysokość sesji [m]" },
                        maxForceN: { type: "number", nullable: true },
                        anchor: {
                            type: "object",
                            nullable: true,
                            properties: { tS: { type: "number" }, heightM: { type: "number" } },
                        },
                        events: { type: "array", items: { $ref: "#/components/schemas/TimelineEvent" } },
                        profile: {
                            type: "array",
                            description: "wysokość co 1 s: [t_s, h_m]",
                            items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
                        },
                    },
                },
                Measurement: {
                    type: "object",
                    description: "Podsumowanie sesji pomiarowej (Pomiary_wyciagow)",
                    required: ["id_sesji", "start_pomiaru", "koniec_pomiaru"],
                    properties: {
                        id_sesji: { type: "string", description: "<id urządzenia>:<uid sesji>" },
                        id_urzadzenia: { type: "string", nullable: true },
                        start_pomiaru: { type: "string", format: "date-time" },
                        koniec_pomiaru: { type: "string", format: "date-time" },
                        max_wysokosc: { type: "number", nullable: true },
                        min_wysokosc: { type: "number", nullable: true },
                        max_sila: { type: "number", nullable: true, description: "[N]" },
                        liczba_zdarzen: { type: "integer" },
                        utracone_proc: { type: "number", nullable: true },
                        oprogramowanie: { type: "string", nullable: true },
                    },
                },
                NewAscent: {
                    type: "object",
                    required: ["id_przejscia", "id_drogi", "data"],
                    properties: {
                        id_przejscia: { type: "string", description: "UUID generowany przez klienta" },
                        id_drogi: { type: "string" },
                        data: { type: "string", format: "date" },
                        nazwa_stylu: { type: "string", enum: ["OS", "Flash", "RP", "AF", "TR"], default: "RP" },
                        notatka: { type: "string", maxLength: 2000 },
                        timeline_data: { $ref: "#/components/schemas/TimelineV2" },
                        pomiar: { $ref: "#/components/schemas/Measurement" },
                    },
                },
                NewRoute: {
                    type: "object",
                    required: ["nazwa_drogi", "typ_drogi", "wycena"],
                    properties: {
                        nazwa_drogi: { type: "string", maxLength: 100 },
                        typ_drogi: { type: "string", enum: ["Sport", "Trad", "Mixed trad", "Boulder"] },
                        id_skaly: { type: "integer", description: "droga w skałach" },
                        id_rejonu: { type: "integer", description: "sztuczna ścianka (wtedy tylko Sport)" },
                        wycena: { type: "string", description: "klucz Skale_linowe.francuska albo Skale_boulderowe.font" },
                        dlugosc_drogi: { type: "integer" },
                        liczba_ringow: { type: "integer" },
                        wysokosc: { type: "number", description: "tylko Boulder" },
                        opis: { type: "string", maxLength: 1000 },
                        id_drogi: { type: "string", description: "opcjonalnie: ID wyliczone przez klienta (weryfikowane)" },
                    },
                },
                CatalogResponse: {
                    type: "object",
                    properties: {
                        mode: { type: "string", enum: ["full", "delta", "unchanged"] },
                        cursor: { type: "string", format: "date-time" },
                        instanceId: { type: "string", format: "uuid", description: "Identyfikator bazy - zmienia się po jej resecie; klient porzuca wtedy kursory" },
                        version: { type: "string" },
                        tables: {
                            type: "object",
                            description: "nazwa tabeli -> zmienione wiersze (rejony, sektory, skaly, drogi, *_szczegoly, słowniki)",
                            additionalProperties: { type: "array", items: { type: "object" } },
                        },
                        deleted: {
                            type: "object",
                            description: "nazwa tabeli -> klucze usuniętych wierszy (tylko mode=delta)",
                            additionalProperties: { type: "array", items: { type: "string" } },
                        },
                    },
                },
                Route: {
                    type: "object",
                    properties: {
                        id_drogi: { type: "integer" },
                        typ_drogi: { type: "string" },
                        nazwa_drogi: { type: "string" },
                        wycena: { type: "string" },
                        nazwa_skaly: { type: "string" },
                        nazwa_rejonu: { type: "string" },
                    },
                },
                Region: {
                    type: "object",
                    properties: {
                        id_rejonu: { type: "integer" },
                        nazwa_rejonu: { type: "string" },
                        kraj: { type: "string" },
                        czy_sztuczny: { type: "boolean", description: "sztuczna ścianka wspinaczkowa" },
                    },
                },
                Rock: {
                    type: "object",
                    properties: {
                        id_skaly: { type: "integer" },
                        nazwa_skaly: { type: "string" },
                        materia: { type: "string" },
                        czy_zakaz: { type: "boolean" },
                    },
                },
                Sector: {
                    type: "object",
                    properties: {
                        id_sektoru: { type: "integer" },
                        nazwa_sektoru: { type: "string" },
                        id_rejonu: { type: "integer" },
                    },
                },
                Notification: {
                    type: "object",
                    properties: {
                        id_uzytkownika: { type: "integer" },
                        username: { type: "string" },
						imie: { type: "string" },
						nazwisko: { type: "string" },
						id_przejscia: { type: "integer" },
						id_drogi: { type: "integer" },
						nazwa_drogi: { type: "string" },
						data_reakcji: { type: "string", format: "date-time" },
                        wyswietlono: { type: "boolean" },
                    },
                },
            },
        },
        security: [
            {
                bearerAuth: [],
            },
        ],
        servers: [
            {
                url: `http://localhost:${PORT || 8443}`,
                description: "Development server",
            },
        ],
    },
    apis: ["./routes/*.ts", "./routes/*.js"], // Path to the API docs
};
