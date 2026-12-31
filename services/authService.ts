import argon2 from "argon2";
import crypto from "crypto";
import pool, { query } from "../db/db.js";

const hashToken = (token: string) =>
    crypto.createHash("sha256").update(token).digest("hex");

// Rejestruje wydany refresh token. Bez wpisu w tej tabeli token nie pozwoli odświeżyć sesji.
// family: rodzina tokenów jednego logowania (przy rotacji ta sama, przy nowym logowaniu - nowa).
export const saveRefreshToken = async (token: string, userId: number, expiresAt: Date, family?: string) => {
    // Przy okazji sprzątamy wygasłe tokeny tego użytkownika
    await query(
        "DELETE FROM Tokeny_odswiezania WHERE id_uzytkownika = $1 AND wygasa < now()",
        [userId],
    );
    await query(
        `INSERT INTO Tokeny_odswiezania (token_hash, id_uzytkownika, wygasa, rodzina)
         VALUES ($1, $2, $3, COALESCE($4::UUID, gen_random_uuid()))
         ON CONFLICT (token_hash) DO NOTHING`,
        [hashToken(token), userId, expiresAt, family ?? null],
    );
};

// Tolerancja na ponowienie odświeżenia (odpowiedź serwera zgubiona w słabym zasięgu): w tym czasie
// zużyty token może posłużyć jeszcze raz bez alarmu. Później ponowne użycie = wyciek tokenu.
const reuseGraceSeconds = () => {
    const value = Number(process.env.REFRESH_REUSE_GRACE_S);
    return Number.isFinite(value) && value >= 0 ? value : 30;
};

export type RotationResult =
    | { status: "ok"; userId: number; family: string }
    | { status: "invalid" }
    | { status: "reused"; userId: number };

// Zużywa refresh token przy odświeżeniu sesji (rotacja). Wywołujący wydaje potem nowy token z tej samej rodziny.
//  ok      - token aktywny (albo ponowienie w tolerancji) -> można wydać nowy,
//  invalid - nieznany, wygasły albo unieważniony (wylogowanie, reset hasła),
//  reused  - zużyty token użyty ponownie po czasie tolerancji: cała rodzina (sesja) zostaje unieważniona.
export const rotateRefreshToken = async (token: string): Promise<RotationResult> => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query(
            `SELECT id_uzytkownika, rodzina, wygasa > now() AS aktywny,
                    uzyty IS NOT NULL AS zuzyty,
                    uzyty > now() - make_interval(secs => $2) AS w_tolerancji
             FROM Tokeny_odswiezania WHERE token_hash = $1 FOR UPDATE`,
            [hashToken(token), reuseGraceSeconds()],
        );
        const row = found.rows[0];
        let result: RotationResult;
        if (!row || !row.aktywny) {
            result = { status: "invalid" };
        } else if (row.zuzyty && !row.w_tolerancji) {
            await client.query("DELETE FROM Tokeny_odswiezania WHERE rodzina = $1", [row.rodzina]);
            result = { status: "reused", userId: row.id_uzytkownika };
        } else {
            if (!row.zuzyty) {
                await client.query("UPDATE Tokeny_odswiezania SET uzyty = now() WHERE token_hash = $1", [hashToken(token)]);
            }
            result = { status: "ok", userId: row.id_uzytkownika, family: row.rodzina };
        }
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
    } finally {
        client.release();
    }
};

// Wylogowanie: unieważnia całą rodzinę tokenu - działa też ze starszym (już zrotowanym) tokenem
export const revokeRefreshToken = async (token: string) => {
    await query(
        `DELETE FROM Tokeny_odswiezania
         WHERE rodzina = (SELECT rodzina FROM Tokeny_odswiezania WHERE token_hash = $1)`,
        [hashToken(token)],
    );
};

export const registerUser = async (userData: {
    username: string;
    password: string;
    email: string;
    firstName: string;
    lastName: string;
}) => {
    const { username, password, email, firstName, lastName } = userData;
    const salt = crypto.randomBytes(16).toString("hex");
    const hashedPassword = await argon2.hash(password + salt, {
        type: argon2.argon2id,
    });

    try {
        const result = await query(
            `INSERT INTO Uzytkownicy (login, email, haslo, sol, imie, nazwisko) 
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id_uzytkownika`,
            [username, email, hashedPassword, salt, firstName, lastName],
        );

        return {
            success: true,
            userId: result.rows[0].id_uzytkownika,
        };
    } catch (error: any) {
        if (error.code === "23505") {
            if (error.detail.includes("login"))
                throw new Error("USER_ALREADY_EXISTS");
            if (error.detail.includes("email"))
                throw new Error("EMAIL_ALREADY_EXISTS");
        }
        if (error.code === "23514") {
            if (error.constraint === "check_password_length")
                throw new Error("INVALID_PASSWORD_LENGTH");
            if (error.constraint === "check_email_format")
                throw new Error("INVALID_EMAIL_FORMAT");
        }
        throw error;
    }
};

export const resetUserPassword = async (token: string, newPassword: string) => {
    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

    const salt = crypto.randomBytes(16).toString("hex");
    const hashedPassword = await argon2.hash(newPassword + salt, {
        type: argon2.argon2id,
    });

    // Zużycie tokenu i zmiana hasła w jednej transakcji
    const client = await pool.connect();
    let failure: string | null = null;
    try {
        await client.query("BEGIN");

        // DELETE ... RETURNING: token można wykorzystać dokładnie raz, także przy równoległych żądaniach
        const result = await client.query(
            "DELETE FROM tokeny_resetu WHERE token = $1 RETURNING id_uzytkownika, wygasa",
            [hashedToken],
        );
        const data = result.rows[0];

        if (!data) {
            failure = "INVALID_TOKEN";
        } else if (Date.now() > new Date(data.wygasa).getTime()) {
            failure = "EXPIRED_TOKEN";
        } else {
            const updateResult = await client.query(
                "UPDATE Uzytkownicy SET haslo = $1, sol = $2 WHERE id_uzytkownika = $3",
                [hashedPassword, salt, data.id_uzytkownika],
            );
            if (updateResult.rowCount === 0) {
                failure = "FAILED_UPDATE_USER_PASSWORD";
            } else {
                // Zmiana hasła kończy wszystkie dotychczasowe sesje użytkownika
                await client.query(
                    "DELETE FROM Tokeny_odswiezania WHERE id_uzytkownika = $1",
                    [data.id_uzytkownika],
                );
            }
        }

        // Wygasły token też zostaje usunięty, więc zatwierdzamy w każdym przypadku
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
    } finally {
        client.release();
    }

    if (failure) {
        throw new Error(failure);
    }
};

// Skrót do porównań dla nieistniejących kont (liczony raz, przy pierwszej potrzebie)
let dummyHashPromise: Promise<string> | null = null;
const dummyHash = () =>
    (dummyHashPromise ??= argon2.hash(crypto.randomBytes(16).toString("hex"), { type: argon2.argon2id }));

export const authenticateUser = async (login: string, password: string) => {
    const result = await query(
        "SELECT id_uzytkownika, login, haslo, sol, email, imie, nazwisko, czy_deweloper FROM Uzytkownicy WHERE login = $1 OR email = $1",
        [login],
    );

    const user = result.rows[0];
    if (!user) {
        // Ten sam koszt co przy złym haśle - czas odpowiedzi nie zdradza, czy konto istnieje
        await argon2.verify(await dummyHash(), password).catch(() => false);
        throw new Error("INVALID_CREDENTIALS");
    }

    // Weryfikacja: argon2.verify(hash, hasło + sól)
    const isPasswordValid = await argon2.verify(
        user.haslo,
        password + user.sol,
    );

    if (!isPasswordValid) {
        throw new Error("INVALID_CREDENTIALS");
    }

    return {
        id: user.id_uzytkownika,
        username: user.login,
        email: user.email,
        firstName: user.imie,
        lastName: user.nazwisko,
        isDeveloper: Boolean(user.czy_deweloper),
    };
};
