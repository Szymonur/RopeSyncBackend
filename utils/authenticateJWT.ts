import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { JwtPayload } from "../types/user.js";

const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET as string;

// Weryfikacja access tokenu (nagłówek "Authorization: Bearer <token>").
// Algorytm przypięty do HS256 - token z innym algorytmem (np. "none") jest odrzucany.
// (Usunięty statyczny token deweloperski: przy NODE_ENV=development żądanie BEZ tokenu
// logowało jako użytkownik 1 - przy takiej konfiguracji na serwerze API byłoby otwarte dla każdego.)
export const authenticateAccesJWT = (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        return res.status(401).json({ message: "Authorization header missing" });
    }

    const [scheme, token] = authHeader.split(" ");
    if (scheme !== "Bearer" || !token) {
        return res.status(401).json({ message: "Token missing" });
    }

    try {
        const decoded = jwt.verify(token, JWT_ACCESS_SECRET, { algorithms: ["HS256"] }) as JwtPayload;
        if (!Number.isInteger(Number(decoded?.id))) {
            return res.status(403).json({ message: "Invalid or expired token" });
        }
        req.user = decoded;
        next();
    } catch {
        return res.status(403).json({ message: "Invalid or expired token" });
    }
};

export default authenticateAccesJWT;
