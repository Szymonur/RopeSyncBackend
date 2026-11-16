import argon2 from "argon2";
import crypto from "crypto";
import pool, { query } from "../db/db.js";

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

export const authenticateUser = async (login: string, password: string) => {
    const result = await query(
        "SELECT id_uzytkownika, login, haslo, sol, email, imie, nazwisko FROM Uzytkownicy WHERE login = $1 OR email = $1",
        [login],
    );

    const user = result.rows[0];
    if (!user) {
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
    };
};
