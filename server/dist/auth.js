import jwt from "jsonwebtoken";
export function auth(req, res, next) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token)
        return res.status(401).json({ error: "Sign in required" });
    try {
        const data = jwt.verify(token, process.env.JWT_SECRET);
        req.userId = data.userId;
        next();
    }
    catch {
        return res.status(401).json({ error: "Session expired. Sign in again." });
    }
}
