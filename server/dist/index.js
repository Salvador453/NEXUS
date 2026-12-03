import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import OpenAI from "openai";
import path from "path";
import { fileURLToPath } from "url";
import { pool, initDb } from "./db.js";
import { auth } from "./auth.js";
dotenv.config();
const app = express();
const PORT = Number(process.env.PORT || 10000);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET)
    throw new Error("JWT_SECRET is required");
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
app.use(cors());
app.use(express.json({ limit: "12mb" }));
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const userId = (req) => Number(req.userId);
const amount = (v, allowZero = false) => {
    const n = Number(v);
    return Number.isFinite(n) && (allowZero ? n >= 0 : n > 0) ? n : null;
};
const text = (v, max = 180) => String(v ?? "").trim().slice(0, max);
const asyncRoute = (fn) => (req, res) => {
    Promise.resolve(fn(req, res)).catch(error => {
        console.error("NEXUS API:", error);
        if (!res.headersSent)
            res.status(500).json({ error: "Server error. Please try again." });
    });
};
async function award(id, key, metadata = {}) {
    await pool.query("INSERT INTO user_achievements(user_id,achievement_key,metadata) VALUES($1,$2,$3::jsonb) ON CONFLICT(user_id,achievement_key) DO NOTHING", [id, key, JSON.stringify(metadata)]);
}
async function processSavingRules(id) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1)", [id]);
        const rules = await client.query("SELECT id,goal_id,amount,cadence,next_run FROM goal_saving_rules WHERE user_id=$1 AND is_active=true AND next_run<=CURRENT_DATE FOR UPDATE", [id]);
        const todayISO = new Date().toISOString().slice(0, 10);
        for (const rule of rules.rows) {
            let runDate = String(rule.next_run).slice(0, 10);
            let count = 0;
            while (runDate <= todayISO && count < 400) {
                await client.query("INSERT INTO goal_contributions(user_id,goal_id,amount,contributed_on,note) VALUES($1,$2,$3,$4,$5)", [id, rule.goal_id, rule.amount, runDate, "Автоматическое накопление по правилу"]);
                await client.query("UPDATE goals SET current=current+$1 WHERE id=$2 AND user_id=$3", [rule.amount, rule.goal_id, id]);
                const next = await client.query(`SELECT ($1::date + CASE WHEN $2='daily' THEN interval '1 day'
            WHEN $2='weekly' THEN interval '7 days' ELSE interval '1 month' END)::date AS next_date`, [runDate, rule.cadence]);
                runDate = String(next.rows[0].next_date).slice(0, 10);
                count++;
            }
            await client.query("UPDATE goal_saving_rules SET next_run=$1 WHERE id=$2 AND user_id=$3", [runDate, rule.id, id]);
        }
        await client.query("COMMIT");
    }
    catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
    finally {
        client.release();
    }
}
app.get("/api/health", (_req, res) => res.json({ status: "ok", app: "NEXUS", version: "4.0" }));
// AUTH
app.post("/api/auth/register", asyncRoute(async (req, res) => {
    const email = text(req.body.email, 254).toLowerCase();
    const password = String(req.body.password || "");
    const name = text(req.body.name || req.body.display_name || "NEXUS user", 80);
    if (!email.includes("@"))
        return res.status(400).json({ error: "Enter a valid email" });
    if (password.length < 8)
        return res.status(400).json({ error: "Password must contain at least 8 characters" });
    const exists = await pool.query("SELECT id FROM users WHERE email=$1", [email]);
    if (exists.rowCount)
        return res.status(409).json({ error: "Account already exists" });
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query("INSERT INTO users(email,password_hash,display_name) VALUES($1,$2,$3) RETURNING id,email,display_name", [email, hash, name || "NEXUS user"]);
    const user = result.rows[0];
    await pool.query("INSERT INTO wallets(user_id,name,kind,is_default) VALUES($1,'Основной кошелёк','cash',true)", [user.id]);
    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "30d" });
    res.json({ token, user: { id: user.id, email: user.email, display_name: user.display_name } });
}));
app.post("/api/auth/login", asyncRoute(async (req, res) => {
    const email = text(req.body.email, 254).toLowerCase();
    const password = String(req.body.password || "");
    const result = await pool.query("SELECT * FROM users WHERE email=$1", [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash)))
        return res.status(401).json({ error: "Invalid email or password" });
    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "30d" });
    res.json({ token, user: { id: user.id, email: user.email, display_name: user.display_name } });
}));
app.get("/api/me", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("SELECT id,email,display_name,created_at FROM users WHERE id=$1", [userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "User not found" });
    res.json(r.rows[0]);
}));
// FINANCIAL SUMMARY
app.get("/api/summary", auth, asyncRoute(async (req, res) => {
    const id = userId(req);
    await processSavingRules(id);
    const [monthly, capital, debts] = await Promise.all([
        pool.query(`SELECT COALESCE(SUM(amount) FILTER(WHERE type='income'),0) income,
      COALESCE(SUM(amount) FILTER(WHERE type='expense'),0) expense
      FROM transactions WHERE user_id=$1 AND occurred_on>=date_trunc('month',CURRENT_DATE)::date
      AND occurred_on<(date_trunc('month',CURRENT_DATE)+interval '1 month')::date`, [id]),
        pool.query(`SELECT COALESCE(SUM(w.opening_balance+COALESCE(t.net,0)+COALESCE(tr.net,0)),0) capital
      FROM wallets w
      LEFT JOIN (SELECT wallet_id,SUM(CASE WHEN type='income' THEN amount ELSE -amount END) net
        FROM transactions WHERE user_id=$1 GROUP BY wallet_id) t ON t.wallet_id=w.id
      LEFT JOIN (SELECT wallet_id,SUM(net) net FROM (
        SELECT to_wallet_id wallet_id,SUM(amount) net FROM wallet_transfers WHERE user_id=$1 GROUP BY to_wallet_id
        UNION ALL SELECT from_wallet_id wallet_id,-SUM(amount) net FROM wallet_transfers WHERE user_id=$1 GROUP BY from_wallet_id
      ) q GROUP BY wallet_id) tr ON tr.wallet_id=w.id WHERE w.user_id=$1`, [id]),
        pool.query(`SELECT COALESCE(SUM(remaining) FILTER(WHERE direction='i_owe' AND is_settled=false),0) liabilities,
      COALESCE(SUM(remaining) FILTER(WHERE direction='owed_to_me' AND is_settled=false),0) receivables
      FROM debts WHERE user_id=$1`, [id])
    ]);
    const income = Number(monthly.rows[0].income), expense = Number(monthly.rows[0].expense);
    const assets = Number(capital.rows[0].capital), liabilities = Number(debts.rows[0].liabilities), receivables = Number(debts.rows[0].receivables);
    const netWorth = assets + receivables - liabilities;
    await pool.query(`INSERT INTO net_worth_snapshots(user_id,snapshot_date,assets,liabilities,net_worth)
    VALUES($1,CURRENT_DATE,$2,$3,$4) ON CONFLICT(user_id,snapshot_date)
    DO UPDATE SET assets=EXCLUDED.assets,liabilities=EXCLUDED.liabilities,net_worth=EXCLUDED.net_worth`, [id, assets + receivables, liabilities, netWorth]);
    const accruedQ = await pool.query("SELECT COALESCE(SUM(amount),0) accrued FROM work_shifts WHERE user_id=$1 AND status='worked'", [id]);
    const paidQ = await pool.query("SELECT COALESCE(SUM(amount),0) paid FROM work_payouts WHERE user_id=$1", [id]);
    const accrued = Number(accruedQ.rows[0].accrued), paid = Number(paidQ.rows[0].paid);
    res.json({ income, expense, balance: income - expense, capital: assets, liabilities, receivables, netWorth, accrued, paid, pending: Math.max(0, accrued - paid) });
}));
// TRANSACTIONS
app.get("/api/transactions", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`SELECT t.*,w.name wallet_name FROM transactions t
    LEFT JOIN wallets w ON w.id=t.wallet_id WHERE t.user_id=$1 ORDER BY occurred_on DESC,t.id DESC LIMIT 500`, [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/transactions", auth, asyncRoute(async (req, res) => {
    const id = userId(req), a = amount(req.body.amount), type = text(req.body.type, 12), category = text(req.body.category, 80);
    if (!a || !["income", "expense"].includes(type) || !category)
        return res.status(400).json({ error: "Invalid transaction data" });
    let walletId = req.body.wallet_id ? Number(req.body.wallet_id) : null;
    if (walletId) {
        const w = await pool.query("SELECT id FROM wallets WHERE id=$1 AND user_id=$2", [walletId, id]);
        if (!w.rowCount)
            return res.status(404).json({ error: "Wallet not found" });
    }
    else {
        const w = await pool.query("SELECT id FROM wallets WHERE user_id=$1 ORDER BY is_default DESC,id LIMIT 1", [id]);
        walletId = w.rows[0]?.id ?? null;
    }
    const r = await pool.query(`INSERT INTO transactions(user_id,type,amount,category,note,occurred_on,wallet_id)
    VALUES($1,$2,$3,$4,$5,COALESCE($6::date,CURRENT_DATE),$7) RETURNING *`, [id, type, a, category, text(req.body.note, 500), req.body.occurred_on || null, walletId]);
    if (type === "expense" && (!req.body.occurred_on || String(req.body.occurred_on).slice(0, 7) === new Date().toISOString().slice(0, 7))) {
        const budget = await pool.query("SELECT monthly_limit FROM budgets WHERE user_id=$1 AND category=$2 AND month_start=date_trunc('month',CURRENT_DATE)::date", [id, category]);
        if (budget.rowCount) {
            const spent = await pool.query("SELECT COALESCE(SUM(amount),0) total FROM transactions WHERE user_id=$1 AND type='expense' AND category=$2 AND occurred_on>=date_trunc('month',CURRENT_DATE)::date", [id, category]);
            if (Number(spent.rows[0].total) > Number(budget.rows[0].monthly_limit)) {
                await pool.query(`INSERT INTO nexus_notifications(user_id,title,body,kind)
          SELECT $1,$2,$3,'warning'
          WHERE NOT EXISTS(SELECT 1 FROM nexus_notifications WHERE user_id=$1 AND title=$2
            AND created_at>=date_trunc('month',CURRENT_DATE))`, [id, `Превышен бюджет: ${category}`, `Расходы составляют ${Number(spent.rows[0].total).toFixed(0)} ₴ при лимите ${Number(budget.rows[0].monthly_limit).toFixed(0)} ₴.`]);
            }
        }
    }
    const txCount = await pool.query("SELECT COUNT(*)::int count FROM transactions WHERE user_id=$1", [id]);
    if (Number(txCount.rows[0].count) >= 1)
        await award(id, "first_operation");
    if (Number(txCount.rows[0].count) >= 10)
        await award(id, "ten_operations");
    res.json(r.rows[0]);
}));
app.delete("/api/transactions/:id", auth, asyncRoute(async (req, res) => {
    await pool.query("DELETE FROM transactions WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]);
    res.json({ success: true });
}));
// WALLETS AND INTERNAL TRANSFERS
app.get("/api/wallets", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`SELECT w.*,w.opening_balance+COALESCE(t.net,0)+COALESCE(x.net,0) balance
    FROM wallets w LEFT JOIN (SELECT wallet_id,SUM(CASE WHEN type='income' THEN amount ELSE -amount END) net
      FROM transactions WHERE user_id=$1 GROUP BY wallet_id)t ON t.wallet_id=w.id
    LEFT JOIN (SELECT wallet_id,SUM(net) net FROM (
      SELECT to_wallet_id wallet_id,SUM(amount) net FROM wallet_transfers WHERE user_id=$1 GROUP BY to_wallet_id
      UNION ALL SELECT from_wallet_id wallet_id,-SUM(amount) net FROM wallet_transfers WHERE user_id=$1 GROUP BY from_wallet_id
    )q GROUP BY wallet_id)x ON x.wallet_id=w.id WHERE w.user_id=$1 ORDER BY w.is_default DESC,w.id`, [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/wallets", auth, asyncRoute(async (req, res) => {
    const name = text(req.body.name, 80), kind = text(req.body.kind || "cash", 16), opening = amount(req.body.opening_balance ?? 0, true);
    if (!name || opening === null || !["cash", "card", "bank", "savings", "other"].includes(kind))
        return res.status(400).json({ error: "Invalid wallet data" });
    const r = await pool.query("INSERT INTO wallets(user_id,name,kind,currency,opening_balance) VALUES($1,$2,$3,$4,$5) RETURNING *", [userId(req), name, kind, text(req.body.currency || "UAH", 3), opening]);
    res.json(r.rows[0]);
}));
app.patch("/api/wallets/:id", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`UPDATE wallets SET name=COALESCE($1,name),kind=COALESCE($2,kind),opening_balance=COALESCE($3,opening_balance)
    WHERE id=$4 AND user_id=$5 RETURNING *`, [req.body.name ?? null, req.body.kind ?? null, req.body.opening_balance ?? null, req.params.id, userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "Wallet not found" });
    res.json(r.rows[0]);
}));
app.delete("/api/wallets/:id", auth, asyncRoute(async (req, res) => {
    const id = userId(req), count = await pool.query("SELECT COUNT(*) FROM wallets WHERE user_id=$1", [id]);
    if (Number(count.rows[0].count) <= 1)
        return res.status(400).json({ error: "You must keep at least one wallet" });
    const linked = await pool.query("SELECT 1 FROM transactions WHERE wallet_id=$1 UNION SELECT 1 FROM wallet_transfers WHERE from_wallet_id=$1 OR to_wallet_id=$1 LIMIT 1", [req.params.id]);
    if (linked.rowCount)
        return res.status(400).json({ error: "Move or delete linked operations before deleting this wallet" });
    const selected = await pool.query("SELECT is_default FROM wallets WHERE id=$1 AND user_id=$2", [req.params.id, id]);
    if (!selected.rowCount)
        return res.status(404).json({ error: "Wallet not found" });
    await pool.query("DELETE FROM wallets WHERE id=$1 AND user_id=$2", [req.params.id, id]);
    if (selected.rows[0].is_default) {
        await pool.query("UPDATE wallets SET is_default=true WHERE id=(SELECT id FROM wallets WHERE user_id=$1 ORDER BY id LIMIT 1)", [id]);
    }
    res.json({ success: true });
}));
app.get("/api/transfers", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`SELECT t.*,a.name from_name,b.name to_name FROM wallet_transfers t
    JOIN wallets a ON a.id=t.from_wallet_id JOIN wallets b ON b.id=t.to_wallet_id
    WHERE t.user_id=$1 ORDER BY transferred_at DESC`, [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/transfers", auth, asyncRoute(async (req, res) => {
    const id = userId(req), a = amount(req.body.amount), from = Number(req.body.from_wallet_id), to = Number(req.body.to_wallet_id);
    if (!a || !from || !to || from === to)
        return res.status(400).json({ error: "Invalid transfer" });
    const w = await pool.query("SELECT id FROM wallets WHERE user_id=$1 AND id=ANY($2::bigint[])", [id, [from, to]]);
    if (w.rowCount !== 2)
        return res.status(400).json({ error: "Both wallets must belong to your account" });
    const r = await pool.query("INSERT INTO wallet_transfers(user_id,from_wallet_id,to_wallet_id,amount,note) VALUES($1,$2,$3,$4,$5) RETURNING *", [id, from, to, a, text(req.body.note, 300)]);
    res.json(r.rows[0]);
}));
app.delete("/api/transfers/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM wallet_transfers WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// SALARY PAYOUTS: partial payouts become real income on the selected account.
app.post("/api/salary-payouts", auth, asyncRoute(async (req, res) => {
    const id = userId(req), a = amount(req.body.amount), walletId = Number(req.body.wallet_id);
    if (!a || !walletId)
        return res.status(400).json({ error: "Укажи сумму и счёт получения" });
    const wallet = await pool.query("SELECT id FROM wallets WHERE id=$1 AND user_id=$2", [walletId, id]);
    if (!wallet.rowCount)
        return res.status(404).json({ error: "Счёт не найден" });
    const accrued = await pool.query("SELECT COALESCE(SUM(amount),0) n FROM work_shifts WHERE user_id=$1 AND status='worked'", [id]);
    const paid = await pool.query("SELECT COALESCE(SUM(amount),0) n FROM work_payouts WHERE user_id=$1", [id]);
    const pending = Number(accrued.rows[0].n) - Number(paid.rows[0].n);
    if (a > pending + 0.001)
        return res.status(400).json({ error: "Сумма выплаты больше начисленного остатка" });
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const tr = await client.query("INSERT INTO transactions(user_id,type,amount,category,note,occurred_on,wallet_id) VALUES($1,'income',$2,'Зарплата',$3,CURRENT_DATE,$4) RETURNING id", [id, a, text(req.body.note || "Выплата за смены", 300), walletId]);
        const result = await client.query("INSERT INTO work_payouts(user_id,amount,wallet_id,transaction_id,note) VALUES($1,$2,$3,$4,$5) RETURNING *", [id, a, walletId, tr.rows[0].id, text(req.body.note, 300)]);
        await client.query("COMMIT");
        res.json(result.rows[0]);
    }
    catch (e) {
        await client.query("ROLLBACK");
        throw e;
    }
    finally {
        client.release();
    }
}));
app.get("/api/salary-payouts", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT p.*,w.name wallet_name FROM work_payouts p LEFT JOIN wallets w ON w.id=p.wallet_id WHERE p.user_id=$1 ORDER BY paid_on DESC,id DESC", [userId(req)]); res.json(r.rows); }));
// LEGACY WORK SHIFTS (kept for old data and compatibility)
app.get("/api/shifts", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT * FROM shifts WHERE user_id=$1 ORDER BY shift_date DESC", [userId(req)]); res.json(r.rows); }));
app.post("/api/shifts", auth, asyncRoute(async (req, res) => {
    const date = req.body.shift_date, h = amount(req.body.hours ?? 0, true), a = amount(req.body.amount ?? 0, true), status = text(req.body.status || "worked", 20);
    if (!date || h === null || a === null || !["worked", "day_off", "planned"].includes(status))
        return res.status(400).json({ error: "Invalid shift" });
    const r = await pool.query(`INSERT INTO shifts(user_id,shift_date,status,hours,pay_type,amount,note) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(user_id,shift_date) DO UPDATE SET status=EXCLUDED.status,hours=EXCLUDED.hours,pay_type=EXCLUDED.pay_type,amount=EXCLUDED.amount,note=EXCLUDED.note RETURNING *`, [userId(req), date, status, h, text(req.body.pay_type || "per_shift", 20), a, text(req.body.note, 300)]);
    res.json(r.rows[0]);
}));
app.delete("/api/shifts/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM shifts WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// MULTIPLE WORKPLACES AND SHIFTS
app.get("/api/workplaces", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT * FROM workplaces WHERE user_id=$1 ORDER BY id", [userId(req)]); res.json(r.rows); }));
app.post("/api/workplaces", auth, asyncRoute(async (req, res) => {
    const name = text(req.body.name, 80), rate = amount(req.body.rate ?? 0, true), pay = text(req.body.pay_type || "per_shift", 20);
    if (!name || rate === null || !["per_shift", "hourly", "fixed"].includes(pay))
        return res.status(400).json({ error: "Invalid workplace" });
    const r = await pool.query("INSERT INTO workplaces(user_id,name,pay_type,rate,color) VALUES($1,$2,$3,$4,$5) RETURNING *", [userId(req), name, pay, rate, text(req.body.color || "#55e9e0", 16)]);
    res.json(r.rows[0]);
}));
app.patch("/api/workplaces/:id", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`UPDATE workplaces SET name=COALESCE($1,name),rate=COALESCE($2,rate),is_active=COALESCE($3,is_active),color=COALESCE($4,color)
    WHERE id=$5 AND user_id=$6 RETURNING *`, [req.body.name ?? null, req.body.rate ?? null, req.body.is_active ?? null, req.body.color ?? null, req.params.id, userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "Workplace not found" });
    res.json(r.rows[0]);
}));
app.delete("/api/workplaces/:id", auth, asyncRoute(async (req, res) => { const r = await pool.query("DELETE FROM workplaces WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); if (!r.rowCount)
    return res.status(404).json({ error: "Workplace not found" }); res.json({ success: true }); }));
app.get("/api/work-shifts", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`SELECT s.*,w.name workplace_name,w.color workplace_color,w.pay_type workplace_pay_type
    FROM work_shifts s JOIN workplaces w ON w.id=s.workplace_id WHERE s.user_id=$1 ORDER BY shift_date DESC,id DESC`, [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/work-shifts", auth, asyncRoute(async (req, res) => {
    const id = userId(req), workplace = Number(req.body.workplace_id), date = req.body.shift_date, h = amount(req.body.hours ?? 0, true), a = amount(req.body.amount ?? 0, true), status = text(req.body.status || "worked", 20);
    if (!workplace || !date || h === null || a === null || !["worked", "day_off", "planned"].includes(status))
        return res.status(400).json({ error: "Invalid work shift" });
    const w = await pool.query("SELECT id FROM workplaces WHERE id=$1 AND user_id=$2", [workplace, id]);
    if (!w.rowCount)
        return res.status(404).json({ error: "Workplace not found" });
    const payType = text(req.body.pay_type || "hourly", 20), rate = amount(req.body.rate ?? 0, true), breakMinutes = Number(req.body.break_minutes || 0);
    if (!["hourly", "fixed"].includes(payType) || !Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 1440)
        return res.status(400).json({ error: "Invalid shift settings" });
    const r = await pool.query("INSERT INTO work_shifts(user_id,workplace_id,shift_date,status,hours,amount,note,start_time,end_time,break_minutes,pay_type,rate) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *", [id, workplace, date, status, h, a, text(req.body.note, 300), req.body.start_time || null, req.body.end_time || null, breakMinutes, payType, rate ?? 0]);
    res.json(r.rows[0]);
}));
app.delete("/api/work-shifts/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM work_shifts WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// GOALS AND CONTRIBUTIONS
app.get("/api/goals", auth, asyncRoute(async (req, res) => {
    await processSavingRules(userId(req));
    const r = await pool.query(`SELECT g.*,COALESCE(c.total,0) contributed FROM goals g LEFT JOIN
    (SELECT goal_id,SUM(amount) total FROM goal_contributions WHERE user_id=$1 GROUP BY goal_id)c ON c.goal_id=g.id
    WHERE g.user_id=$1 ORDER BY created_at DESC`, [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/goals", auth, asyncRoute(async (req, res) => {
    const title = text(req.body.title, 100), target = amount(req.body.target), current = amount(req.body.current ?? 0, true);
    if (!title || !target || current === null)
        return res.status(400).json({ error: "Invalid goal" });
    const id = userId(req);
    const r = await pool.query("INSERT INTO goals(user_id,title,target,current,due_date) VALUES($1,$2,$3,$4,$5) RETURNING *", [id, title, target, current, req.body.due_date || null]);
    await award(id, "first_goal");
    res.json(r.rows[0]);
}));
app.patch("/api/goals/:id", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("UPDATE goals SET title=COALESCE($1,title),target=COALESCE($2,target),current=COALESCE($3,current),due_date=COALESCE($4,due_date) WHERE id=$5 AND user_id=$6 RETURNING *", [req.body.title ?? null, req.body.target ?? null, req.body.current ?? null, req.body.due_date ?? null, req.params.id, userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "Goal not found" });
    res.json(r.rows[0]);
}));
app.delete("/api/goals/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM goals WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
app.get("/api/goals/:id/contributions", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("SELECT * FROM goal_contributions WHERE goal_id=$1 AND user_id=$2 ORDER BY contributed_on DESC,id DESC", [req.params.id, userId(req)]);
    res.json(r.rows);
}));
app.post("/api/goals/:id/contributions", auth, asyncRoute(async (req, res) => {
    const id = userId(req), a = amount(req.body.amount);
    if (!a)
        return res.status(400).json({ error: "Invalid contribution" });
    const goal = await pool.query("SELECT id FROM goals WHERE id=$1 AND user_id=$2", [req.params.id, id]);
    if (!goal.rowCount)
        return res.status(404).json({ error: "Goal not found" });
    const c = await pool.query("INSERT INTO goal_contributions(user_id,goal_id,amount,contributed_on,note) VALUES($1,$2,$3,COALESCE($4::date,CURRENT_DATE),$5) RETURNING *", [id, req.params.id, a, req.body.contributed_on || null, text(req.body.note, 200)]);
    await pool.query("UPDATE goals SET current=current+$1 WHERE id=$2 AND user_id=$3", [a, req.params.id, id]);
    const updated = await pool.query("SELECT current,target FROM goals WHERE id=$1 AND user_id=$2", [req.params.id, id]);
    if (updated.rowCount && Number(updated.rows[0].current) >= Number(updated.rows[0].target))
        await award(id, "goal_completed", { goal_id: Number(req.params.id) });
    res.json(c.rows[0]);
}));
// DEBTS
app.get("/api/debts", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT * FROM debts WHERE user_id=$1 ORDER BY is_settled,created_at DESC", [userId(req)]); res.json(r.rows); }));
app.post("/api/debts", auth, asyncRoute(async (req, res) => {
    const person = text(req.body.person, 100), a = amount(req.body.amount), direction = text(req.body.direction, 20);
    if (!person || !a || !["i_owe", "owed_to_me"].includes(direction))
        return res.status(400).json({ error: "Invalid debt" });
    const r = await pool.query("INSERT INTO debts(user_id,person,direction,amount,remaining,due_date,note) VALUES($1,$2,$3,$4,$4,$5,$6) RETURNING *", [userId(req), person, direction, a, req.body.due_date || null, text(req.body.note, 300)]);
    res.json(r.rows[0]);
}));
app.patch("/api/debts/:id", auth, asyncRoute(async (req, res) => {
    const remaining = req.body.remaining === undefined ? null : amount(req.body.remaining, true);
    if (req.body.remaining !== undefined && remaining === null)
        return res.status(400).json({ error: "Invalid remaining amount" });
    const r = await pool.query("UPDATE debts SET remaining=COALESCE($1,remaining),is_settled=COALESCE($2,is_settled),note=COALESCE($3,note),due_date=COALESCE($4,due_date) WHERE id=$5 AND user_id=$6 RETURNING *", [remaining, req.body.is_settled ?? null, req.body.note ?? null, req.body.due_date ?? null, req.params.id, userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "Debt not found" });
    res.json(r.rows[0]);
}));
app.delete("/api/debts/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM debts WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// RECURRING PAYMENTS / SUBSCRIPTIONS
app.get("/api/recurring", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT * FROM recurring_payments WHERE user_id=$1 ORDER BY is_active DESC,next_due", [userId(req)]); res.json(r.rows); }));
app.post("/api/recurring", auth, asyncRoute(async (req, res) => {
    const title = text(req.body.title, 100), a = amount(req.body.amount), cadence = text(req.body.cadence || "monthly", 20), category = text(req.body.category || "Подписки", 80);
    if (!title || !a || !req.body.next_due || !["weekly", "monthly", "yearly"].includes(cadence))
        return res.status(400).json({ error: "Invalid recurring payment" });
    let walletId = req.body.wallet_id ? Number(req.body.wallet_id) : null;
    if (walletId) {
        const w = await pool.query("SELECT id FROM wallets WHERE id=$1 AND user_id=$2", [walletId, userId(req)]);
        if (!w.rowCount)
            return res.status(404).json({ error: "Wallet not found" });
    }
    else {
        const w = await pool.query("SELECT id FROM wallets WHERE user_id=$1 ORDER BY is_default DESC,id LIMIT 1", [userId(req)]);
        walletId = w.rows[0]?.id ?? null;
    }
    const r = await pool.query("INSERT INTO recurring_payments(user_id,title,amount,category,cadence,next_due,wallet_id,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *", [userId(req), title, a, category, cadence, req.body.next_due, walletId, text(req.body.note, 300)]);
    res.json(r.rows[0]);
}));
app.patch("/api/recurring/:id", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("UPDATE recurring_payments SET title=COALESCE($1,title),amount=COALESCE($2,amount),category=COALESCE($3,category),cadence=COALESCE($4,cadence),next_due=COALESCE($5,next_due),is_active=COALESCE($6,is_active),note=COALESCE($7,note) WHERE id=$8 AND user_id=$9 RETURNING *", [req.body.title ?? null, req.body.amount ?? null, req.body.category ?? null, req.body.cadence ?? null, req.body.next_due ?? null, req.body.is_active ?? null, req.body.note ?? null, req.params.id, userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "Recurring payment not found" });
    res.json(r.rows[0]);
}));
app.post("/api/recurring/:id/pay", auth, asyncRoute(async (req, res) => {
    const id = userId(req), client = await pool.connect();
    try {
        await client.query("BEGIN");
        const found = await client.query("SELECT * FROM recurring_payments WHERE id=$1 AND user_id=$2 AND is_active=true FOR UPDATE", [req.params.id, id]);
        if (!found.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Active recurring payment not found" });
        }
        const item = found.rows[0];
        const tx = await client.query(`INSERT INTO transactions(user_id,type,amount,category,note,occurred_on,wallet_id)
      VALUES($1,'expense',$2,$3,$4,CURRENT_DATE,$5) RETURNING *`, [id, item.amount, item.category, `Регулярный платёж: ${item.title}`, item.wallet_id]);
        const advanced = await client.query(`UPDATE recurring_payments SET next_due=GREATEST(next_due,CURRENT_DATE)+
      CASE WHEN cadence='weekly' THEN interval '7 days' WHEN cadence='yearly' THEN interval '1 year' ELSE interval '1 month' END
      WHERE id=$1 AND user_id=$2 RETURNING next_due`, [req.params.id, id]);
        await client.query("INSERT INTO nexus_notifications(user_id,title,body,kind) VALUES($1,$2,$3,'success')", [id, `Платёж учтён: ${item.title}`, `Сумма ${Number(item.amount).toFixed(0)} ₴. Следующая дата: ${advanced.rows[0].next_due}.`]);
        await client.query("COMMIT");
        res.json({ transaction: tx.rows[0], next_due: advanced.rows[0].next_due });
    }
    catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
    finally {
        client.release();
    }
}));
app.delete("/api/recurring/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM recurring_payments WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// BUDGETS
app.get("/api/budgets", auth, asyncRoute(async (req, res) => {
    const r = await pool.query(`SELECT b.*,COALESCE(t.spent,0) spent FROM budgets b LEFT JOIN
    (SELECT category,SUM(amount) spent FROM transactions WHERE user_id=$1 AND type='expense'
      AND occurred_on>=date_trunc('month',CURRENT_DATE)::date AND occurred_on<(date_trunc('month',CURRENT_DATE)+interval '1 month')::date GROUP BY category)t
    ON t.category=b.category WHERE b.user_id=$1 AND b.month_start=date_trunc('month',CURRENT_DATE)::date ORDER BY b.category`, [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/budgets", auth, asyncRoute(async (req, res) => {
    const category = text(req.body.category, 80), limit = amount(req.body.monthly_limit);
    if (!category || !limit)
        return res.status(400).json({ error: "Invalid budget" });
    const r = await pool.query(`INSERT INTO budgets(user_id,category,monthly_limit,month_start) VALUES($1,$2,$3,date_trunc('month',CURRENT_DATE)::date)
    ON CONFLICT(user_id,category,month_start) DO UPDATE SET monthly_limit=EXCLUDED.monthly_limit RETURNING *`, [userId(req), category, limit]);
    res.json(r.rows[0]);
}));
app.delete("/api/budgets/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM budgets WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// SAVING RULES
app.get("/api/saving-rules", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT r.*,g.title goal_title FROM goal_saving_rules r JOIN goals g ON g.id=r.goal_id WHERE r.user_id=$1 ORDER BY r.id DESC", [userId(req)]); res.json(r.rows); }));
app.post("/api/saving-rules", auth, asyncRoute(async (req, res) => {
    const a = amount(req.body.amount), goal = Number(req.body.goal_id), cadence = text(req.body.cadence, 20);
    if (!a || !goal || !["daily", "weekly", "monthly"].includes(cadence) || !req.body.next_run)
        return res.status(400).json({ error: "Invalid saving rule" });
    const g = await pool.query("SELECT id FROM goals WHERE id=$1 AND user_id=$2", [goal, userId(req)]);
    if (!g.rowCount)
        return res.status(404).json({ error: "Goal not found" });
    const r = await pool.query("INSERT INTO goal_saving_rules(user_id,goal_id,amount,cadence,next_run) VALUES($1,$2,$3,$4,$5) RETURNING *", [userId(req), goal, a, cadence, req.body.next_run]);
    res.json(r.rows[0]);
}));
app.patch("/api/saving-rules/:id", auth, asyncRoute(async (req, res) => { const r = await pool.query("UPDATE goal_saving_rules SET is_active=COALESCE($1,is_active),amount=COALESCE($2,amount),next_run=COALESCE($3,next_run) WHERE id=$4 AND user_id=$5 RETURNING *", [req.body.is_active ?? null, req.body.amount ?? null, req.body.next_run ?? null, req.params.id, userId(req)]); if (!r.rowCount)
    return res.status(404).json({ error: "Rule not found" }); res.json(r.rows[0]); }));
app.delete("/api/saving-rules/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM goal_saving_rules WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// REMINDERS AND NOTIFICATIONS
app.get("/api/reminders", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT * FROM reminders WHERE user_id=$1 ORDER BY done,remind_at NULLS LAST,created_at DESC", [userId(req)]); res.json(r.rows); }));
app.post("/api/reminders", auth, asyncRoute(async (req, res) => {
    const title = text(req.body.title, 160);
    if (!title)
        return res.status(400).json({ error: "Reminder title required" });
    const r = await pool.query("INSERT INTO reminders(user_id,title,remind_at) VALUES($1,$2,$3) RETURNING *", [userId(req), title, req.body.remind_at || null]);
    res.json(r.rows[0]);
}));
app.patch("/api/reminders/:id", auth, asyncRoute(async (req, res) => { const r = await pool.query("UPDATE reminders SET title=COALESCE($1,title),remind_at=COALESCE($2,remind_at),done=COALESCE($3,done) WHERE id=$4 AND user_id=$5 RETURNING *", [req.body.title ?? null, req.body.remind_at ?? null, req.body.done ?? null, req.params.id, userId(req)]); if (!r.rowCount)
    return res.status(404).json({ error: "Reminder not found" }); res.json(r.rows[0]); }));
app.delete("/api/reminders/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM reminders WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
app.get("/api/notifications", auth, asyncRoute(async (req, res) => { const r = await pool.query("SELECT * FROM nexus_notifications WHERE user_id=$1 ORDER BY is_read,created_at DESC LIMIT 100", [userId(req)]); res.json(r.rows); }));
app.post("/api/notifications", auth, asyncRoute(async (req, res) => { const title = text(req.body.title, 160); if (!title)
    return res.status(400).json({ error: "Title required" }); const r = await pool.query("INSERT INTO nexus_notifications(user_id,title,body,kind) VALUES($1,$2,$3,$4) RETURNING *", [userId(req), title, text(req.body.body, 500), text(req.body.kind || "info", 20)]); res.json(r.rows[0]); }));
app.patch("/api/notifications/:id", auth, asyncRoute(async (req, res) => { const r = await pool.query("UPDATE nexus_notifications SET is_read=COALESCE($1,is_read) WHERE id=$2 AND user_id=$3 RETURNING *", [req.body.is_read ?? null, req.params.id, userId(req)]); if (!r.rowCount)
    return res.status(404).json({ error: "Notification not found" }); res.json(r.rows[0]); }));
app.delete("/api/notifications/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM nexus_notifications WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// PRIVATE DOCUMENTS: authenticated PostgreSQL BYTEA storage, max 8 MB
function validSignature(buffer, mime) {
    if (mime === "image/jpeg")
        return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (mime === "image/png")
        return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (mime === "image/webp")
        return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
    if (mime === "application/pdf")
        return buffer.length >= 5 && buffer.toString("ascii", 0, 5) === "%PDF-";
    return false;
}
app.get("/api/documents", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("SELECT id,title,category,original_name,mime_type,byte_size,created_at FROM private_documents WHERE user_id=$1 ORDER BY created_at DESC", [userId(req)]);
    res.json(r.rows);
}));
app.post("/api/documents", auth, asyncRoute(async (req, res) => {
    const title = text(req.body.title || req.body.name, 160), category = text(req.body.category || "Другое", 80), original = text(req.body.original_name || req.body.file_name || "document", 180), mime = text(req.body.mime_type || req.body.type, 80), encoded = String(req.body.data || req.body.base64 || "");
    if (!title || !encoded)
        return res.status(400).json({ error: "Document data is required" });
    if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mime))
        return res.status(415).json({ error: "Only JPG, PNG, WebP and PDF files are supported" });
    const clean = encoded.replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(clean, "base64");
    if (!buffer.length || buffer.length > 8388608)
        return res.status(413).json({ error: "File must be smaller than 8 MB" });
    if (!validSignature(buffer, mime))
        return res.status(400).json({ error: "File content does not match its type" });
    const r = await pool.query("INSERT INTO private_documents(user_id,title,category,original_name,mime_type,byte_size,file_data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,title,category,original_name,mime_type,byte_size,created_at", [userId(req), title, category, original, mime, buffer.length, buffer]);
    res.json(r.rows[0]);
}));
app.get("/api/documents/:id", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("SELECT title,original_name,mime_type,file_data FROM private_documents WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]);
    if (!r.rowCount)
        return res.status(404).json({ error: "Document not found" });
    const d = r.rows[0];
    res.setHeader("Content-Type", d.mime_type);
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(d.original_name)}`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(d.file_data);
}));
app.delete("/api/documents/:id", auth, asyncRoute(async (req, res) => { await pool.query("DELETE FROM private_documents WHERE id=$1 AND user_id=$2", [req.params.id, userId(req)]); res.json({ success: true }); }));
// ANALYTICS / HISTORY / FORECAST INPUTS
app.get("/api/analytics", auth, asyncRoute(async (req, res) => {
    const id = userId(req);
    const [categories, months, snapshots, work, goals] = await Promise.all([
        pool.query(`SELECT category,SUM(amount) amount FROM transactions WHERE user_id=$1 AND type='expense'
      AND occurred_on>=CURRENT_DATE-interval '6 months' GROUP BY category ORDER BY amount DESC`, [id]),
        pool.query(`SELECT to_char(date_trunc('month',occurred_on),'YYYY-MM') month,
      COALESCE(SUM(amount) FILTER(WHERE type='income'),0) income,
      COALESCE(SUM(amount) FILTER(WHERE type='expense'),0) expense
      FROM transactions WHERE user_id=$1 AND occurred_on>=date_trunc('month',CURRENT_DATE)-interval '11 months'
      GROUP BY 1 ORDER BY 1`, [id]),
        pool.query("SELECT * FROM net_worth_snapshots WHERE user_id=$1 ORDER BY snapshot_date DESC LIMIT 365", [id]),
        pool.query(`SELECT COALESCE(SUM(hours),0) hours,COALESCE(SUM(amount),0) earnings,COUNT(*) shifts
      FROM work_shifts WHERE user_id=$1 AND status='worked' AND shift_date>=date_trunc('month',CURRENT_DATE)::date`, [id]),
        pool.query("SELECT COUNT(*) total,COUNT(*) FILTER(WHERE current>=target) completed FROM goals WHERE user_id=$1", [id])
    ]);
    res.json({ categories: categories.rows, months: months.rows, netWorth: snapshots.rows.reverse(), work: work.rows[0], goals: goals.rows[0] });
}));
// ACHIEVEMENTS
app.get("/api/achievements", auth, asyncRoute(async (req, res) => {
    const r = await pool.query("SELECT * FROM user_achievements WHERE user_id=$1 ORDER BY unlocked_at DESC", [userId(req)]);
    res.json(r.rows);
}));
// BACKUP
app.get("/api/backup", auth, asyncRoute(async (req, res) => {
    const id = userId(req);
    const tables = ["users", "wallets", "transactions", "wallet_transfers", "shifts", "workplaces", "work_shifts", "goals", "goal_contributions", "goal_saving_rules", "debts", "recurring_payments", "budgets", "reminders", "nexus_notifications", "net_worth_snapshots", "user_achievements"];
    const backup = { exported_at: new Date().toISOString(), version: "3.0", data: {} };
    for (const table of tables) {
        const where = table === "users" ? "id=$1" : "user_id=$1";
        const selection = table === "users" ? "id,email,display_name,created_at" : "*";
        const r = await pool.query(`SELECT ${selection} FROM ${table} WHERE ${where}`, [id]);
        backup.data[table] = r.rows;
    }
    const docs = await pool.query("SELECT id,title,category,original_name,mime_type,byte_size,created_at FROM private_documents WHERE user_id=$1", [id]);
    backup.data.private_documents_metadata = docs.rows;
    res.json(backup);
}));
// AI: read-only financial assistant with access to EVERY section of the app.
// Mutations remain explicit UI actions; the agent can also suggest navigation.
app.get("/api/ai/context", auth, asyncRoute(async (req, res) => {
    const id = userId(req);
    const q = (sql) => pool.query(sql, [id]).then(r => r.rows).catch(() => []);
    const context = {
        today: new Date().toISOString().slice(0, 10), currency: "UAH (₴)",
        profile: (await q("SELECT display_name,email,created_at FROM users WHERE id=$1"))[0],
        summary: (await q(`SELECT
      (SELECT COALESCE(SUM(balance),0) FROM wallets WHERE user_id=$1) capital,
      (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id=$1 AND type='income' AND occurred_on>=date_trunc('month',CURRENT_DATE)::date) month_income,
      (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id=$1 AND type='expense' AND occurred_on>=date_trunc('month',CURRENT_DATE)::date) month_expense`))[0],
        wallets: await q("SELECT id,name,kind,balance FROM wallets WHERE user_id=$1 ORDER BY id"),
        transactions: await q("SELECT type,category,amount,occurred_on,note FROM transactions WHERE user_id=$1 ORDER BY occurred_on DESC,id DESC LIMIT 60"),
        workplaces: await q("SELECT id,name,pay_type,rate,color FROM workplaces WHERE user_id=$1"),
        shifts: await q("SELECT workplace_id,shift_date,hours,amount,status FROM work_shifts WHERE user_id=$1 AND shift_date>=CURRENT_DATE-interval '60 days' ORDER BY shift_date DESC LIMIT 60"),
        transfers: await q("SELECT amount,note,created_at FROM wallet_transfers WHERE user_id=$1 ORDER BY id DESC LIMIT 20"),
        goals: await q("SELECT id,title,target,current FROM goals WHERE user_id=$1 ORDER BY id"),
        budgets: await q("SELECT category,monthly_limit FROM budgets WHERE user_id=$1"),
        debts: await q("SELECT person,direction,total,remaining,is_settled FROM debts WHERE user_id=$1 ORDER BY is_settled LIMIT 30"),
        recurring: await q("SELECT name,amount,cadence,next_due,is_active FROM recurring_payments WHERE user_id=$1 ORDER BY next_due LIMIT 30"),
        reminders: await q("SELECT title,remind_at,done FROM reminders WHERE user_id=$1 ORDER BY done,remind_at LIMIT 30"),
        analytics: (await Promise.resolve(pool.query(`SELECT
      (SELECT json_agg(x) FROM (SELECT to_char(date_trunc('month',occurred_on),'YYYY-MM') m,COALESCE(SUM(amount) FILTER(WHERE type='income'),0) income,COALESCE(SUM(amount) FILTER(WHERE type='expense'),0) expense FROM transactions WHERE user_id=$1 AND occurred_on>=date_trunc('month',CURRENT_DATE)-interval '11 months' GROUP BY 1 ORDER BY 1) x) months,
      (SELECT json_agg(x) FROM (SELECT category,SUM(amount) total FROM transactions WHERE user_id=$1 AND type='expense' AND occurred_on>=CURRENT_DATE-interval '90 days' GROUP BY category ORDER BY total DESC LIMIT 12) x) categories`, [id]))).rows[0],
    };
    res.json(context);
}));
app.post("/api/ai/chat", auth, asyncRoute(async (req, res) => {
    const message = text(req.body.message, 4000);
    if (!message)
        return res.status(400).json({ error: "Message required" });
    const history = Array.isArray(req.body.history)
        ? req.body.history.filter((h) => h && (h.role === "user" || h.role === "assistant")).slice(-12)
            .map((h) => ({ role: h.role, content: String(h.content || "").slice(0, 4000) })) : [];
    const id = userId(req);
    // Gather live data from every section of the application (read-only snapshot).
    const q = (sql) => pool.query(sql, [id]).then(r => r.rows).catch(() => []);
    const [profile, wallets, transactions, workplaces, shifts, transfers, goals, budgets, debts, recurring, reminders, snapshot] = await Promise.all([
        q("SELECT display_name,email,created_at FROM users WHERE id=$1"),
        q("SELECT id,name,kind,balance FROM wallets WHERE user_id=$1 ORDER BY id"),
        q("SELECT type,category,amount,occurred_on,note FROM transactions WHERE user_id=$1 ORDER BY occurred_on DESC,id DESC LIMIT 60"),
        q("SELECT id,name,pay_type,rate,color FROM workplaces WHERE user_id=$1"),
        q("SELECT workplace_id,shift_date,hours,amount,status FROM work_shifts WHERE user_id=$1 AND shift_date>=CURRENT_DATE-interval '60 days' ORDER BY shift_date DESC LIMIT 60"),
        q("SELECT amount,note,created_at FROM wallet_transfers WHERE user_id=$1 ORDER BY id DESC LIMIT 20"),
        q("SELECT id,title,target,current FROM goals WHERE user_id=$1 ORDER BY id"),
        q("SELECT category,monthly_limit FROM budgets WHERE user_id=$1"),
        q("SELECT person,direction,total,remaining,is_settled FROM debts WHERE user_id=$1 ORDER BY is_settled LIMIT 30"),
        q("SELECT name,amount,cadence,next_due,is_active FROM recurring_payments WHERE user_id=$1 ORDER BY next_due LIMIT 30"),
        q("SELECT title,remind_at,done FROM reminders WHERE user_id=$1 ORDER BY done,remind_at NULLS LAST LIMIT 30"),
        pool.query(`SELECT
      (SELECT COALESCE(SUM(balance),0) FROM wallets WHERE user_id=$1) capital,
      (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id=$1 AND type='income' AND occurred_on>=date_trunc('month',CURRENT_DATE)::date) month_income,
      (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id=$1 AND type='expense' AND occurred_on>=date_trunc('month',CURRENT_DATE)::date) month_expense
      `, [id]).then(r => r.rows[0]).catch(() => ({})),
    ]);
    const months = await q(`SELECT to_char(date_trunc('month',occurred_on),'YYYY-MM') m,COALESCE(SUM(amount) FILTER(WHERE type='income'),0) income,COALESCE(SUM(amount) FILTER(WHERE type='expense'),0) expense FROM transactions WHERE user_id=$1 AND occurred_on>=date_trunc('month',CURRENT_DATE)-interval '11 months' GROUP BY 1 ORDER BY 1`).catch(() => []);
    const categories = await q(`SELECT category,SUM(amount) total FROM transactions WHERE user_id=$1 AND type='expense' AND occurred_on>=CURRENT_DATE-interval '90 days' GROUP BY category ORDER BY total DESC LIMIT 12`).catch(() => []);
    const context = JSON.stringify({
        today: new Date().toISOString().slice(0, 10), currency: "UAH (₴)",
        sections: {
            home: { caption: "Главная", data: { ...snapshot } },
            calendar: { caption: "Календарь смен", data: { workplaces, shifts } },
            money: { caption: "Деньги: счета, операции, переводы, бюджеты", data: { wallets, transactions, transfers, budgets } },
            stats: { caption: "Статистика", data: { months, categories } },
            goals: { caption: "Цели", data: { goals } },
            debts: { caption: "Долги", data: { debts } },
            recurring: { caption: "Регулярные платежи", data: { recurring } },
            reminders: { caption: "Напоминания", data: { reminders } },
        },
        profile: profile[0],
    });
    if (!openai) {
        return res.json({ reply: "AI-сервис пока не подключён. Данные приложения сохраняются, а для AI-анализа нужно настроить OPENAI_API_KEY в Render.", actions: [] });
    }
    const completion = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        messages: [
            { role: "system", content: `Ты NEXUS AI — умный финансовый помощник внутри приложения личных финансов. У тебя есть актуальный снимок ВСЕХ разделов приложения: Главная (капитал), Календарь (смены и места работы), Деньги (счета, операции, переводы, бюджеты), Статистика, Цели, Долги, Регулярные платежи, Напоминания.
Отвечай по-русски, дружелюбно, конкретно и с числами (валюта — гривна ₴). Опирайся ТОЛЬКО на переданный контекст, ничего не выдумывай; если данных нет — честно скажи и предложи добавить их в нужном разделе. Прогнозы подавай как оценки, не гарантии. Ты не можешь изменять данные — подсказывай пользователю, в каком разделе это сделать.
В конце ответа отдельной строкой добавляй метку полезного перехода в формате NAV:/раздел, где раздел один из: home, calendar, money, stats, goals. Пример: NAV:money
Данные контекста (JSON): ${context}` },
            ...history, { role: "user", content: message }
        ],
        temperature: 0.3, max_tokens: 700
    });
    let reply = completion.choices[0]?.message?.content || "Не удалось сформировать ответ.";
    let navigate;
    const navMatch = reply.match(/NAV:\s*(home|calendar|money|stats|goals)\s*$/i);
    if (navMatch) {
        navigate = navMatch[1].toLowerCase();
        reply = reply.replace(navMatch[0], "").trim();
    }
    res.json({ reply, navigate });
}));
// Static client build (Render serves the API and built web app from one service)
const clientDist = path.resolve(__dirname, "../../client/dist");
app.use(express.static(clientDist));
app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/"))
        return next();
    res.sendFile(path.join(clientDist, "index.html"), err => { if (err)
        next(); });
});
app.use((err, _req, res, _next) => {
    console.error(err);
    if (!res.headersSent)
        res.status(500).json({ error: "Unexpected server error" });
});
initDb().then(() => {
    app.listen(PORT, () => console.log(`NEXUS 3.0 listening on ${PORT}`));
}).catch(error => { console.error("Database initialization failed", error); process.exit(1); });
