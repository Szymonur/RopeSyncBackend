import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import {
    authenticateUser,
    registerUser,
    resetUserPassword,
    saveRefreshToken,
    rotateRefreshToken,
    revokeRefreshToken,
} from "../services/authService.js";
import { query } from "../db/db.js";
import { validateEmail } from "../utils/vadidateEmail.js";
import { sendResetPasswordEmail } from "../services/emailService.js";
import {
    clearRefreshCookie,
    isWebClient,
    originAllowed,
    readRefreshCookie,
    setRefreshCookie,
} from "../utils/refreshCookie.js";

const router = express.Router();

// Minimalna walidacja po stronie serwera (aplikacja ma własną, ale API musi bronić się samo)
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const isValidPassword = (value: unknown): value is string =>
    typeof value === "string" &&
    value.length >= PASSWORD_MIN_LENGTH &&
    value.length <= PASSWORD_MAX_LENGTH;
const isValidUsername = (value: unknown): value is string =>
    typeof value === "string" && /^[A-Za-z0-9_.-]{3,30}$/.test(value);
const isShortText = (value: unknown, max: number): value is string =>
    typeof value === "string" && value.trim().length > 0 && value.length <= max;

// Czas ważności tokenów: z .env albo domyślnie 15 min / 30 dni (bez wartości logowanie kończyło się błędem 500)
const JWT_ACCESS_EXPIRATION_TIME = (process.env.JWT_ACCESS_EXPIRATION_TIME || "15m") as any;
const JWT_REFRESH_EXPIRATION_TIME = (process.env.JWT_REFRESH_EXPIRATION_TIME || "30d") as any;
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET as any;
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET as any;

interface JwtPayload {
    id: number | string;
    username: string;
    role: string;
}

/**
 * @openapi
 * /auth/login:
 *   post:
 *     tags:
 *       - Auth
 *     summary: User login
 *     description: Authenticates a user and returns access and refresh tokens along with user profile. Z nagłówkiem X-Client web refresh token trafia do ciasteczka HttpOnly i nie ma go w treści.
 *     parameters:
 *       - in: header
 *         name: X-Client
 *         required: false
 *         schema:
 *           type: string
 *           enum: [web]
 *         description: "web = wersja przeglądarkowa: refresh token w ciasteczku HttpOnly rs_refresh (Path=/auth, SameSite=Strict) zamiast w treści; wymagany nagłówek Origin z CORS_ORIGINS"
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: Login successful, returns tokens and user data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 accessToken:
 *                   type: string
 *                 refreshToken:
 *                   type: string
 *                 userId:
 *                   type: integer
 *                 username:
 *                   type: string
 *                 firstName:
 *                   type: string
 *                 lastName:
 *                   type: string
 *                 email:
 *                   type: string
 *                 isDeveloper:
 *                   type: boolean
 *                   description: Konto deweloperskie (narzędzia urządzenia w aplikacji)
 *       400:
 *         description: Login and password are required
 *       401:
 *         description: Invalid credentials
 *       500:
 *         description: Server error during login
 */
// Nowy refresh token zapisany w bazie. family: przy rotacji rodzina poprzedniego tokenu, przy logowaniu - nowa.
// jwtid: każdy token jest inny - bez niego dwa logowania w tej samej sekundzie (np. dwa urządzenia)
// dostałyby identyczny token, a wylogowanie jednego kończyłoby sesję drugiego.
const issueRefreshToken = async (payload: { id: number; username: string }, userId: number, family?: string) => {
    const refreshToken = jwt.sign(payload, JWT_REFRESH_SECRET, {
        expiresIn: JWT_REFRESH_EXPIRATION_TIME,
        jwtid: crypto.randomUUID(),
    });
    const exp = (jwt.decode(refreshToken) as { exp?: number } | null)?.exp;
    const expiresAt = exp ? new Date(exp * 1000) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await saveRefreshToken(refreshToken, userId, expiresAt, family);
    return { refreshToken, expiresAt };
};

router.post("/login", async (req: Request, res: Response) => {
    const { username, password } = req.body;

    if (!username || !password || typeof username !== "string" || typeof password !== "string") {
        return res.status(400).json({ message: "Login i hasło są wymagane" });
    }
    // Dłuższego hasła nie da się założyć - nie liczymy dla niego argon2
    if (password.length > PASSWORD_MAX_LENGTH || username.length > 254) {
        return res.status(401).json({ message: "Nieprawidłowy login lub hasło" });
    }

    try {
        const user = await authenticateUser(username, password);

        const payload = {
            id: user.id,
            username: user.username,
        };

        const accessToken = jwt.sign(payload, JWT_ACCESS_SECRET, {
            expiresIn: JWT_ACCESS_EXPIRATION_TIME,
        });

        const { refreshToken, expiresAt } = await issueRefreshToken(payload, Number(user.id));

        console.log(`LOGIN: User [${user.username}] login successfully`);

        // Wersja webowa: refresh token tylko w ciasteczku HttpOnly, niedostępny dla skryptów strony
        const web = isWebClient(req);
        if (web) setRefreshCookie(res, refreshToken, expiresAt);

        res.json({
            accessToken,
            ...(web ? {} : { refreshToken }),
            userId: user.id,
            username: user.username,
            firstName: user.firstName,
            lastName: user.lastName,
            email: user.email,
            // Konto deweloperskie: aplikacja pokazuje narzędzia urządzenia (dane na żywo, eksport)
            isDeveloper: user.isDeveloper,
        });
    } catch (error: any) {
        if (error.message === "INVALID_CREDENTIALS") {
            console.log(`LOGIN ERROR: ${error.message}`);
            return res.status(401).json({ message: "Nieprawidłowy login lub hasło" });
        }
        console.error("Login error:", error);
        res.status(500).json({ message: "Błąd serwera podczas logowania" });
    }
});

/**
 * @openapi
 * /auth/register:
 *   post:
 *     tags:
 *       - Auth
 *     summary: Register a new user
 *     description: Creates a new user account in the system.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - password
 *               - email
 *               - firstName
 *               - lastName
 *             properties:
 *               username:
 *                 type: string
 *               password:
 *                 type: string
 *               email:
 *                 type: string
 *               firstName:
 *                 type: string
 *               lastName:
 *                 type: string
 *     responses:
 *       201:
 *         description: User registered successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 userId:
 *                   type: integer
 *       400:
 *         description: All fields are required or invalid input data
 *       409:
 *         description: Username or email already exists
 *       500:
 *         description: Server error during registration
 */
router.post("/register", async (req: Request, res: Response) => {
    const { username, password, firstName, lastName, email } = req.body;

    if (!username || !password || !email || !firstName || !lastName) {
        return res.status(400).json({ message: "All fields are required" });
    }


    if (!isValidUsername(username)) {

        return res.status(400).json({

            message: "Login musi mieć 3-30 znaków (litery, cyfry, kropka, myślnik, podkreślenie)",

        });

    }

    if (!isValidPassword(password)) {

        return res.status(400).json({

            message: `Hasło musi mieć od ${PASSWORD_MIN_LENGTH} do ${PASSWORD_MAX_LENGTH} znaków`,

        });

    }

    if (typeof email !== "string" || !validateEmail(email)) {

        return res.status(400).json({ message: "Nieprawidłowy format adresu e-mail" });

    }

    if (!isShortText(firstName, 60) || !isShortText(lastName, 60)) {

        return res.status(400).json({ message: "Imię i nazwisko mogą mieć maksymalnie 60 znaków" });

    }

    try {
        const result = await registerUser({
            username,
            password,
            email,
            firstName,
            lastName,
        });
        console.log(`REGISTER: User [${result.userId}] registered successfully`);

        res.status(201).json({
            message: "User registered successfully",
            userId: result.userId,
        });
    } catch (error: any) {
        console.log(`ERROR REGISTER: ${error.message}`);
        switch (error.message) {
            case "USER_ALREADY_EXISTS":
                return res.status(409).json({
                    message: "USER_ALREADY_EXISTS: Użytkownik o takim loginie już istnieje",
                });
            case "EMAIL_ALREADY_EXISTS":
                return res.status(409).json({
                    message: "EMAIL_ALREADY_EXISTS: Użytkownik o takim adresie e-mail już istnieje",
                });
            case "INVALID_PASSWORD_LENGTH":
                return res.status(400).json({ message: "Hasło musi mieć odpowiednią długość" });
            case "INVALID_EMAIL_FORMAT":
                return res.status(400).json({ message: "Nieprawidłowy format adresu e-mail" });
            default:
                console.error("Registration error:", error);
                res.status(500).json({ message: "Błąd serwera podczas rejestracji" });
        }
    }
});

/**
 * @openapi
 * /auth/refresh:
 *   post:
 *     tags:
 *       - Auth
 *     summary: Odświeżenie sesji (rotacja refresh tokenu)
 *     description: Zwraca nowy access token i NOWY refresh token; przekazany refresh token zostaje zużyty. Klient musi zapisać nowy refresh token. Ponowne użycie zużytego tokenu po 30 s (REFRESH_REUSE_GRACE_S) unieważnia całą sesję danego logowania. Wersja webowa (X-Client web) wysyła token w ciasteczku i dostaje nowy w ciasteczku, w treści tylko accessToken.
 *     parameters:
 *       - in: header
 *         name: X-Client
 *         required: false
 *         schema:
 *           type: string
 *           enum: [web]
 *         description: "web = wersja przeglądarkowa: refresh token w ciasteczku HttpOnly rs_refresh (Path=/auth, SameSite=Strict) zamiast w treści; wymagany nagłówek Origin z CORS_ORIGINS"
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Aplikacja mobilna - wymagany refreshToken; wersja webowa - bez treści
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Nowa para tokenów
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 accessToken:
 *                   type: string
 *                 refreshToken:
 *                   type: string
 *       401:
 *         description: Refresh token is missing
 *       403:
 *         description: Refresh token is invalid or expired
 */
router.post("/refresh", async (req: Request, res: Response) => {
    const web = isWebClient(req);
    // Wersja webowa: token z ciasteczka, tylko z dozwolonej strony (ochrona przed CSRF)
    if (web && !originAllowed(req)) {
        return res.status(403).json({ message: "Niedozwolone źródło żądania" });
    }
    const bodyToken = req.body?.refreshToken;
    const refreshToken = web ? readRefreshCookie(req) : bodyToken;

    if (!refreshToken || typeof refreshToken !== "string") {
        return res.status(401).json({ message: "Brak Refresh Tokena" });
    }

    let userPayload: JwtPayload;
    try {
        userPayload = jwt.verify(refreshToken, JWT_REFRESH_SECRET, { algorithms: ["HS256"] }) as JwtPayload;
    } catch {
        if (web) clearRefreshCookie(res);
        return res.status(403).json({ message: "Refresh Token jest nieważny lub wygasł" });
    }

    try {
        // Rotacja: token musi być zarejestrowany i niezużyty (nie wylogowany, nie unieważniony resetem
        // hasła). Zużyty token użyty ponownie = wyciek - unieważniamy całą sesję tego logowania.
        const rotation = await rotateRefreshToken(refreshToken);
        if (rotation.status === "reused") {
            console.warn(`SECURITY: ponowne użycie zużytego refresh tokenu (użytkownik ${rotation.userId}) - sesja unieważniona`);
        }
        if (rotation.status !== "ok") {
            if (web) clearRefreshCookie(res);
            return res.status(403).json({ message: "Refresh Token jest nieważny lub wygasł" });
        }

        const payload = { id: Number(userPayload.id), username: userPayload.username };
        const newAccessToken = jwt.sign(payload, JWT_ACCESS_SECRET, { expiresIn: JWT_ACCESS_EXPIRATION_TIME });
        const issued = await issueRefreshToken(payload, rotation.userId, rotation.family);

        if (web) {
            setRefreshCookie(res, issued.refreshToken, issued.expiresAt);
            return res.json({ accessToken: newAccessToken });
        }
        return res.json({ accessToken: newAccessToken, refreshToken: issued.refreshToken });
    } catch (error) {
        console.error("Refresh token error:", error);
        return res.status(500).json({ message: "Błąd serwera podczas odświeżania sesji" });
    }
});

/**
 * @openapi
 * /auth/logout:
 *   post:
 *     tags:
 *       - Auth
 *     summary: Wylogowanie
 *     description: Unieważnia przekazany refresh token (usuwa jego skrót z Tokeny_odswiezania). Zawsze odpowiada 200, także dla nieznanego tokenu. Wersja webowa (X-Client web) - token z ciasteczka, ciasteczko usuwane.
 *     parameters:
 *       - in: header
 *         name: X-Client
 *         required: false
 *         schema:
 *           type: string
 *           enum: [web]
 *         description: "web = wersja przeglądarkowa: refresh token w ciasteczku HttpOnly rs_refresh (Path=/auth, SameSite=Strict) zamiast w treści; wymagany nagłówek Origin z CORS_ORIGINS"
 *     security: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Wylogowano
 */
router.post("/logout", async (req: Request, res: Response) => {
    const web = isWebClient(req);
    // Wylogowanie z obcej strony nie unieważnia sesji (CSRF) - odpowiedź jak zwykle 200
    const trusted = !web || originAllowed(req);
    const refreshToken = web ? (trusted ? readRefreshCookie(req) : null) : req.body?.refreshToken;
    if (web && trusted) clearRefreshCookie(res);
    if (typeof refreshToken === "string" && refreshToken.length > 0) {
        try {
            await revokeRefreshToken(refreshToken);
        } catch (error) {
            console.error("Logout error:", error);
        }
    }
    return res.json({ message: "Wylogowano" });
});

/**
 * @openapi
 * /auth/reset-password:
 *   post:
 *     tags:
 *       - Auth
 *     summary: Request password reset
 *     description: Sends a password reset email if the account exists.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *     responses:
 *       200:
 *         description: Instruction sent to the email address (always returns 200 for security)
 *       400:
 *         description: Email is required or invalid format
 *       500:
 *         description: Server error during password reset request
 */
router.post("/reset-password", async (req: Request, res: Response) => {
    const { email } = req.body;
    try {
        if (!email) {
            return res.status(400).json({ message: "Email jest wymagany!" });
        }
        if (!validateEmail(email)) {
            return res.status(400).json({ message: "Nieprawidłowy format adresu e-mail" });
        }

        const result = await query(
            "SELECT id_uzytkownika, login, email, imie, nazwisko FROM Uzytkownicy WHERE email = $1",
            [email],
        );

        const user = result.rows[0];
        if (user) {
            const resetToken = crypto.randomBytes(32).toString("hex");
            const hashedToken = crypto.createHash("sha256").update(resetToken).digest("hex");
            const tokenExpiry = new Date(Date.now() + 60 * 15 * 1000);

            // Najpierw zapis tokenu, dopiero potem mail - link nigdy nie wskazuje na nieistniejący token
            await query(
                "INSERT INTO Tokeny_resetu (id_uzytkownika, token, wygasa) VALUES ($1, $2, $3)",
                [user.id_uzytkownika, hashedToken, tokenExpiry],
            );

            sendResetPasswordEmail(email, resetToken).catch((err) => {
                console.error("Failed to send email inside route:", err);
            });
        } else {
            console.warn(`Próba resetu dla nieistniejącego emaila: ${email}`);
        }

        return res.status(200).json({
            message: "Jeśli podany adres e-mail istnieje w naszej bazie, wysłaliśmy na niego link do resetu hasła.",
        });
    } catch (error) {
        console.error("Reset password error:", error);
        res.status(500).json({ message: "Błąd serwera podczas restartu hasła" });
    }
});

/**
 * @openapi
 * /auth/reset-password/confirm:
 *   post:
 *     tags:
 *       - Auth
 *     summary: Confirm password reset
 *     description: Resets the user password using a valid reset token.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - token
 *               - newPassword
 *             properties:
 *               token:
 *                 type: string
 *               newPassword:
 *                 type: string
 *     responses:
 *       200:
 *         description: Password successfully changed
 *       400:
 *         description: Missing token or password, or invalid/expired token
 *       404:
 *         description: Account associated with the token no longer exists
 *       500:
 *         description: Server error during password reset confirmation
 */
router.post("/reset-password/confirm", async (req: Request, res: Response) => {
    const { token, newPassword } = req.body;

    try {
        if (!token || !newPassword) {
            return res.status(400).json({ message: "Brak tokenu lub hasła" });
        }
        if (typeof token !== "string" || !isValidPassword(newPassword)) {
            return res.status(400).json({
                message: `Hasło musi mieć od ${PASSWORD_MIN_LENGTH} do ${PASSWORD_MAX_LENGTH} znaków`,
            });
        }
        await resetUserPassword(token, newPassword);

        return res.status(200).json({ message: "Hasło zostało pomyślnie zmienione." });
    } catch (error) {
        console.error("Błąd podczas zapisywania nowego hasła:", error);
        const errorMessage = error instanceof Error ? error.message : "UNKNOWN_ERROR";

        switch (errorMessage) {
            case "INVALID_TOKEN": 
                return res.status(400).json({ message: "Link do resetu hasła jest nieprawidłowy." });
            case "EXPIRED_TOKEN":
                return res.status(400).json({ message: "Link do resetu hasła wygasł. Wygeneruj nową prośbę." });
            case "FAILED_UPDATE_USER_PASSWORD":
                return res.status(404).json({ message: "Konto powiązane z tym linkiem już nie istnieje." });
            default:
                return res.status(500).json({ message: "Wystąpił nieoczekiwany błąd serwera. Spróbuj ponownie później." });
        }
    }
});

export default router;
