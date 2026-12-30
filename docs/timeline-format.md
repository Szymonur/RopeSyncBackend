# Format `timeline_data` v2 (Heightline)

`Przejscia.timeline_data` (JSONB) opisuje przebieg przejścia nagranego urządzeniem RopeSync. Przejście dodane ręcznie ma `timeline_data = NULL`. Starsze formaty nie są obsługiwane (serwer odpowiada 400).

Dane liczy urządzenie asekurującego (zdarzenia z modelu + czujniki wspinacza), a aplikacja tylko je przepisuje. Walidacja: `utils/timeline.ts`, schemat OpenAPI: `TimelineV2`.

```json
{
  "version": 2,
  "source": "device",
  "sessionUid": "a1b2c3d4",
  "startTime": "2027-01-05T17:20:00Z",
  "durationS": 412.5,
  "routeLengthM": 14.6,
  "maxForceN": 3120,
  "anchor": { "tS": 301.2, "heightM": 14.6 },
  "events": [
    { "type": "clip", "tStartS": 25.1, "tEndS": 26.4, "heightM": 2.5, "peakForceN": 110, "confidence": 0.91 },
    { "type": "fall", "tStartS": 140.0, "tEndS": 142.3, "heightM": 8.2, "peakForceN": 3120, "fallDistanceM": 3.4 },
    { "type": "block", "tStartS": 150.0, "tEndS": 170.0, "heightM": 5.0 },
    { "type": "shortRope", "tStartS": 200.0, "tEndS": 202.5, "heightM": 9.1 }
  ],
  "profile": [[0, 0.0], [1, 0.3], [2, 0.7]]
}
```

| pole | znaczenie |
|---|---|
| `version` | zawsze `2` |
| `source` | `device` – dane z urządzenia, `simulation` – dane wygenerowane (testy, demo) |
| `sessionUid` | identyfikator sesji w pamięci urządzenia |
| `startTime` | początek sesji (ISO 8601) |
| `durationS` | czas trwania sesji [s] |
| `routeLengthM` | długość drogi = maksymalna wysokość w sesji (start = 0 m) |
| `maxForceN` | największa siła w linie w całej sesji [N] |
| `anchor` | stanowisko = chwila i wysokość maksimum (model nie wykrywa wpięcia do stanowiska) |
| `events[].type` | `clip` (wpinka), `fall` (odpadnięcie), `block` (blok / odpoczynek na linie), `shortRope` (krótka lina) |
| `events[].tStartS`, `tEndS` | początek i koniec zdarzenia, s od startu sesji; czas trwania = różnica |
| `events[].heightM` | wysokość tuż przed zdarzeniem (barometr, względem startu) |
| `events[].peakForceN` | największa siła w czasie zdarzenia [N] |
| `events[].fallDistanceM` | tylko `fall`: o ile spadła wysokość [m] |
| `events[].confidence` | pewność modelu 0–1 |
| `profile` | przebieg wysokości co 1 s: `[t_s, h_m]` |

Reguła stylu: jeśli w `events` jest `fall` albo `block`, przejście nie może mieć stylu OS, Flash ani RP (lina była obciążona) – zostają AF i TR. Przejście w stylu TR (wędka) nie ma wpinek, pozostałe zdarzenia są takie same.

Razem z przejściem z urządzenia klient wysyła `pomiar` – podsumowanie sesji zapisywane w `Pomiary_wyciagow` w tej samej transakcji. Po ponownej instalacji aplikacji `GET /ascents/changes` zwraca przejścia razem z `timeline_data` i `pomiar`, więc telefon odtwarza wszystko z serwera.
