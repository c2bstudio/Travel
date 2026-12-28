import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { CURRENCIES, directSettlements, MoneyError, proportion, splitExpense, SplitError, toBase, type SplitInput } from "@trailmate/shared";
import { requireUser, sha256 } from "./auth";
import { asUser, pool, type Db, audit, audited } from "./db";
import { body, limit, notFound, Problem, type Env } from "./http";

const id = z.uuid();
const name = z.string().trim().min(1).max(60);
const amount = z.number().int().positive().max(1_000_000_000_00);
const weights = z.record(id, z.number().int().min(0).max(1_000_000)).refine((r) => Object.keys(r).length <= 50);

const Split = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("equal"), members: z.array(id).min(1).max(50) }),
  z.strictObject({ mode: z.literal("shares"), weights }),
  z.strictObject({ mode: z.literal("percent"), basisPoints: weights }),
  z.strictObject({ mode: z.literal("exact"), amounts: z.record(id, z.number().int().min(0).max(1_000_000_000_00)).refine((r) => Object.keys(r).length <= 50) }),
]);
const Expense = z.strictObject({
  id, title: z.string().trim().min(1).max(120), amount, paidBy: id, split: Split,
  currency: z.enum(CURRENCIES).default("INR"),
  rate: z.string().regex(/^\d{1,6}(\.\d{1,8})?$/).refine((r) => Number(r) > 0).optional(), // trip currency per 1 unit
});
const Settlement = z.strictObject({ id, from: id, to: id, amount });

const day = z.iso.date();
const NewTrip = z.strictObject({ name: z.string().trim().min(1).max(120), displayName: name, startsOn: day.optional(), endsOn: day.optional() })
  .refine((t) => (t.startsOn === undefined) === (t.endsOn === undefined), "Give both dates or neither")
  .refine((t) => !t.startsOn || !t.endsOn || (t.endsOn >= t.startsOn && Date.parse(t.endsOn) - Date.parse(t.startsOn) < 60 * 86_400_000), "A trip can be at most 60 days");

const TripChange = z.strictObject({ name: z.string().trim().min(1).max(120).optional(), startsOn: day.optional(), endsOn: day.optional() })
  .refine((t) => t.name !== undefined || t.startsOn !== undefined, "Nothing to change")
  .refine((t) => (t.startsOn === undefined) === (t.endsOn === undefined), "Give both dates or neither")
  .refine((t) => !t.startsOn || !t.endsOn || (t.endsOn >= t.startsOn && Date.parse(t.endsOn) - Date.parse(t.startsOn) < 60 * 86_400_000), "A trip can be at most 60 days");

const param = (value: string) => {
  const parsed = id.safeParse(value);
  if (!parsed.success) throw notFound();
  return parsed.data.toLowerCase(); // one spelling, so lock keys always match
};

/** The caller's member row, or 404 so outsiders cannot tell whether a trip exists. */
async function membership(db: Db, tripId: string, userId: string) {
  const found = await db.query<{ id: string; role: string }>("SELECT id, role FROM trip_members WHERE trip_id = $1 AND user_id = $2", [tripId, userId]);
  if (!found.rows[0]) throw notFound();
  return found.rows[0];
}

/** Serialises count-then-insert limits (and ledger writes) within one trip. */
const lockTrip = (db: Db, tripId: string) => db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [tripId]);

async function owner(db: Db, tripId: string, userId: string) {
  const me = await membership(db, tripId, userId);
  if (me.role !== "owner") throw new Problem(403, "Only the trip owner can do that");
  return me;
}

async function tripView(tripId: string, userId: string) {
  return asUser(userId, async (db) => {
    const me = await membership(db, tripId, userId);
    const trip = (await db.query(`SELECT id, name, base_currency AS currency, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn"
         FROM trips WHERE id = $1`, [tripId])).rows[0];
    const members = (await db.query("SELECT id, display_name AS name, role, upi_id AS upi FROM trip_members WHERE trip_id = $1 ORDER BY joined_at, id LIMIT 100", [tripId])).rows;
    const items = (await db.query(
      `SELECT i.id, i.day_index AS day, to_char(i.visit_time, 'HH24:MI') AS time, i.place_id AS "placeId",
              p.name, p.category, ST_Y(p.geom::geometry) AS lat, ST_X(p.geom::geometry) AS lng FROM trip_items i JOIN places p ON p.id = i.place_id
        WHERE i.trip_id = $1 ORDER BY i.day_index, i.position, i.created_at LIMIT 200`, [tripId])).rows;
    const expenses = (await db.query(
      `SELECT e.id, e.title, e.base_amount_minor AS amount, e.paid_by AS "paidBy", e.voided_at IS NOT NULL AS voided,
              e.currency, e.amount_minor AS "originalAmount", trim_scale(e.fx_rate_to_base)::text AS rate,
              (SELECT jsonb_object_agg(s.member_id, s.base_share_minor) FROM expense_splits s WHERE s.expense_id = e.id) AS shares
         FROM expenses e WHERE e.trip_id = $1 ORDER BY e.created_at DESC LIMIT 100`, [tripId])).rows;
    const payments = (await db.query(
      `SELECT id, from_member AS "from", to_member AS "to", base_amount_minor AS amount, created_at AS at
         FROM settlements WHERE trip_id = $1 ORDER BY created_at DESC, id`, [tripId])).rows.map((p) => ({ ...p, amount: Number(p.amount) }));
    // every bill and payment counts, not only the newest that are listed
    // shortcut: worked out on each view; keep running totals per pair once a trip holds thousands of bills
    const bills = (await db.query(
      `SELECT e.id, e.title, e.paid_by AS "paidBy", jsonb_object_agg(s.member_id, s.base_share_minor) AS shares
         FROM expenses e JOIN expense_splits s ON s.expense_id = e.id
        WHERE e.trip_id = $1 AND e.voided_at IS NULL GROUP BY e.id ORDER BY e.created_at, e.id`, [tripId])).rows;
    const balances = (await db.query<{ member_id: string; net: string }>(
      "SELECT member_id, net_base_minor AS net FROM member_balances WHERE trip_id = $1", [tripId])).rows;
    const net: Record<string, number> = Object.fromEntries(balances.map((b) => [b.member_id, Number(b.net)]));
    const direct = directSettlements(bills, payments);
    return {
      trip,
      me: me.id,
      members,
      items,
      expenses: expenses.map((e) => ({ ...e, amount: Number(e.amount), originalAmount: Number(e.originalAmount) })),
      payments: payments.slice(0, 100),
      // the newest payment like each transfer, from all of them: the app makes the next payment's id from it
      lastPaid: Object.fromEntries(direct.flatMap((t) => {
        const same = payments.find((p) => p.from === t.from && p.to === t.to && p.amount === t.amount);
        return same ? [[`${t.from}:${t.to}:${t.amount}`, same.id]] : [];
      })),
      balances: net,
      // beside the transfers, not in them: installed apps send a transfer back as it came when it is paid
      transfers: direct.map(({ from, to, amount }) => ({ from, to, amount })),
      breakdown: Object.fromEntries(direct.map((t) => [`${t.from}:${t.to}`, t.lines])),
    };
  }, { snapshot: true });
}

export const trips = new Hono<Env>()
  .use("/trips/*", requireUser)
  .use("/trips", requireUser)
  .use("/join", requireUser)
  .get("/trips", async (c) => {
    const rows = await asUser(c.get("userId"), async (db) =>
      (await db.query("SELECT id, name, base_currency AS currency FROM trips ORDER BY created_at DESC LIMIT 50")).rows,
    );
    return c.json({ trips: rows });
  })
  .post("/trips", async (c) => {
    const input = await body(c, NewTrip);
    const userId = c.get("userId");
    limit(`trip-create:${userId}`, 10);
    const tripId = await asUser(userId, async (db) => {
      const made = await db.query<{ id: string }>("INSERT INTO trips (owner_id, name, starts_on, ends_on) VALUES ($1, $2, $3, $4) RETURNING id",
        [userId, input.name, input.startsOn ?? null, input.endsOn ?? null]);
      const tid = made.rows[0]!.id;
      await db.query("INSERT INTO trip_members (trip_id, user_id, display_name, role) VALUES ($1, $2, $3, 'owner')", [tid, userId, input.displayName]);
      return tid;
    });
    return c.json({ id: tripId }, 201);
  })
  .get("/trips/:id", async (c) => c.json(await tripView(param(c.req.param("id")), c.get("userId"))))
  // The app reads money and UPI ids here: a POST can carry the encrypted session, so the answer is sealed.
  .post("/trips/:id/view", async (c) => {
    await body(c, z.strictObject({}));
    return c.json(await tripView(param(c.req.param("id")), c.get("userId")));
  })
  .post("/trips/view", async (c) => {
    await body(c, z.strictObject({}));
    const userId = c.get("userId");
    const rows = await asUser(userId, async (db) =>
      (await db.query<{ net: string }>(
        `SELECT t.id, t.name, t.base_currency AS currency, to_char(t.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(t.ends_on, 'YYYY-MM-DD') AS "endsOn",
                COALESCE(b.net_base_minor, 0) AS net
           FROM trip_members m JOIN trips t ON t.id = m.trip_id LEFT JOIN member_balances b ON b.trip_id = m.trip_id AND b.member_id = m.id
          WHERE m.user_id = $1 ORDER BY t.created_at DESC LIMIT 50`, [userId])).rows,
    );
    return c.json({ trips: rows.map((r) => ({ ...r, net: Number(r.net) })) });
  })
  .post("/trips/:id/invite", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const { minutes } = await body(c, z.strictObject({ minutes: z.union([z.literal(30), z.literal(2880), z.literal(10080)]).default(2880) }));
    const token = randomBytes(24).toString("base64url");
    await asUser(userId, async (db) => {
      await owner(db, tripId, userId);
      await db.query("UPDATE trips SET invite_hash = $2, invite_expires = now() + make_interval(mins => $3) WHERE id = $1", [tripId, sha256(token), minutes]);
    });
    return c.json({ token }, 201);
  })
  .post("/join", async (c) => {
    const input = await body(c, z.strictObject({ token: z.string().min(10).max(100), displayName: name }));
    const userId = c.get("userId");
    limit(`join:${userId}`, 10);
    const tripId = await asUser(userId, async (db) =>
      (await db.query<{ t: string | null }>("SELECT join_trip($1, $2) AS t", [sha256(input.token), input.displayName])).rows[0]?.t,
    );
    if (!tripId) throw new Problem(404, "That invite link is used or expired");
    return c.json({ id: tripId });
  })
  .post("/trips/:id/guests", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const input = await body(c, z.strictObject({ displayName: name }));
    await asUser(userId, async (db) => {
      await owner(db, tripId, userId);
      await lockTrip(db, tripId);
      await owner(db, tripId, userId); // it may have passed on while we waited for the lock
      const count = await db.query<{ n: string }>("SELECT count(*) AS n FROM trip_members WHERE trip_id = $1", [tripId]);
      if (Number(count.rows[0]!.n) >= 50) throw new Problem(409, "A trip can have at most 50 people");
      await db.query("INSERT INTO trip_members (trip_id, display_name, role) VALUES ($1, $2, 'guest')", [tripId, input.displayName]);
    });
    return c.body(null, 201);
  })
  .put("/trips/:id/upi", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const input = await body(c, z.strictObject({ upi: z.string().regex(/^[\w.-]{2,64}@[A-Za-z]{2,32}$/) }));
    await asUser(userId, async (db) => {
      await membership(db, tripId, userId);
      await db.query("SELECT set_my_upi($1, $2)", [tripId, input.upi]);
    });
    return c.body(null, 204);
  })
  .post("/trips/:id/items", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const input = await body(c, z.strictObject({ placeId: id, day: z.number().int().min(0).max(365) }));
    await asUser(userId, async (db) => {
      const me = await membership(db, tripId, userId);
      await lockTrip(db, tripId);
      const count = await db.query<{ n: string }>("SELECT count(*) AS n FROM trip_items WHERE trip_id = $1", [tripId]);
      if (Number(count.rows[0]!.n) >= 200) throw new Problem(409, "The itinerary is full");
      await db.query(`INSERT INTO trip_items (trip_id, place_id, day_index, added_by, position)
         SELECT $1, $2, $3, $4, COALESCE(max(position) + 1, 0) FROM trip_items WHERE trip_id = $1 AND day_index = $3`, [tripId, input.placeId, input.day, me.id]);
    });
    return c.body(null, 201);
  })
  .patch("/trips/:id", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const input = await body(c, TripChange);
    await asUser(userId, async (db) => {
      await owner(db, tripId, userId);
      await db.query("UPDATE trips SET name = COALESCE($2, name), starts_on = COALESCE($3::date, starts_on), ends_on = COALESCE($4::date, ends_on) WHERE id = $1",
        [tripId, input.name ?? null, input.startsOn ?? null, input.endsOn ?? null]);
    });
    return c.body(null, 204);
  })
  .delete("/trips/:id", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    await asUser(userId, async (db) => {
      await owner(db, tripId, userId);
    });
    // service connection: row-level security refuses a write that leaves the row unreadable
    await audited(userId, "trip.delete", c.get("requestId"), "UPDATE trips SET deleted_at = now(), invite_hash = NULL, invite_expires = NULL WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL", [tripId, userId], tripId);
    return c.body(null, 204);
  })
  // The owner removes someone, or a member leaves. Anyone named in a bill stays, or balances would break.
  .delete("/trips/:id/members/:memberId", async (c) => {
    const tripId = param(c.req.param("id"));
    const memberId = param(c.req.param("memberId"));
    const userId = c.get("userId");
    const me = await asUser(userId, (db) => membership(db, tripId, userId));
    if (me.role !== "owner" && me.id !== memberId) throw new Problem(403, "Only the trip owner can remove other people");
    // service connection: a member may delete only their own row, which row-level security does not allow
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await lockTrip(db, tripId);
      // ownership may have passed on while we waited for the lock
      const held = await membership(db, tripId, userId);
      if (held.role !== "owner" && held.id !== memberId) throw new Problem(403, "Only the trip owner can remove other people");
      const target = await db.query<{ role: string }>("SELECT role FROM trip_members WHERE id = $1 AND trip_id = $2 FOR UPDATE", [memberId, tripId]);
      if (!target.rows[0]) throw notFound();
      if (target.rows[0].role === "owner") throw new Problem(409, "The owner cannot leave. Delete the trip instead");
      await db.query("UPDATE trip_items SET added_by = NULL WHERE trip_id = $1 AND added_by = $2", [tripId, memberId]);
      await db.query("DELETE FROM trip_members WHERE id = $1 AND trip_id = $2", [memberId, tripId]);
      await audit(db, userId, "trip.member.remove", c.get("requestId"), memberId);
      await db.query("COMMIT"); // the deferred foreign keys from the ledger are checked here
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if ((e as { code?: string }).code === "23503") throw new Problem(409, "This person is part of a bill or payment, so they stay in the trip");
      throw e;
    } finally {
      db.release();
    }
    return c.body(null, 204);
  })
  .patch("/trips/:id/items/:itemId", async (c) => {
    const tripId = param(c.req.param("id"));
    const itemId = param(c.req.param("itemId"));
    const userId = c.get("userId");
    const input = await body(c, z.strictObject({ day: z.number().int().min(0).max(365).optional(), move: z.enum(["up", "down"]).optional(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional() }));
    await asUser(userId, async (db) => {
      await membership(db, tripId, userId);
      await lockTrip(db, tripId);
      const found = await db.query<{ day: number }>("SELECT day_index AS day FROM trip_items WHERE id = $1 AND trip_id = $2", [itemId, tripId]);
      if (!found.rows[0]) throw notFound();
      const day = input.day ?? found.rows[0].day;
      if (day !== found.rows[0].day) {
        await db.query(
          `UPDATE trip_items SET day_index = $3, position = (SELECT COALESCE(max(position) + 1, 0) FROM trip_items WHERE trip_id = $2 AND day_index = $3)
            WHERE id = $1 AND trip_id = $2`,
          [itemId, tripId, day],
        );
      }
      if (input.time !== undefined) await db.query("UPDATE trip_items SET visit_time = $3 WHERE id = $1 AND trip_id = $2", [itemId, tripId, input.time]);
      if (input.move) {
        const order = (await db.query<{ id: string }>(
          "SELECT id FROM trip_items WHERE trip_id = $1 AND day_index = $2 ORDER BY position, created_at, id", [tripId, day])).rows.map((r) => r.id);
        const from = order.indexOf(itemId), to = from + (input.move === "up" ? -1 : 1);
        if (to >= 0 && to < order.length) [order[from], order[to]] = [order[to]!, order[from]!];
        await db.query(
          `UPDATE trip_items i SET position = o.position - 1 FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, position)
            WHERE i.id = o.id AND i.trip_id = $1`,
          [tripId, order],
        );
      }
    });
    return c.body(null, 204);
  })
  .delete("/trips/:id/items/:itemId", async (c) => {
    const tripId = param(c.req.param("id"));
    const itemId = param(c.req.param("itemId"));
    const userId = c.get("userId");
    await asUser(userId, (db) => membership(db, tripId, userId));
    const done = await pool.query(`UPDATE trip_items SET deleted_at = now() WHERE id = $1 AND trip_id = $2 AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM trip_members m JOIN trips t ON t.id = m.trip_id WHERE m.trip_id = $2 AND m.user_id = $3 AND t.deleted_at IS NULL)`, [itemId, tripId, userId]);
    if (!done.rowCount) throw notFound();
    return c.body(null, 204);
  })
  .post("/trips/:id/expenses", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const input = await body(c, Expense);
    if ((input.currency === "INR") !== (input.rate === undefined)) {
      throw new Problem(400, input.rate ? "A rupee bill takes no exchange rate" : "Enter the exchange rate to rupees");
    }
    const rate = input.rate ?? "1";
    // Shares are always computed here; the client never sends them for equal, shares or percent.
    let shares: Record<string, number>;
    try {
      shares = splitExpense(input.amount, input.split as SplitInput, input.paidBy);
    } catch (e) {
      if (e instanceof SplitError) throw new Problem(400, e.message);
      throw e;
    }
    let base: number;
    try {
      base = toBase(input.amount, rate);
    } catch (e) {
      if (e instanceof MoneyError) throw new Problem(400, "That amount is out of range in rupees");
      throw e;
    }
    if (base <= 0 || base > 1_000_000_000_00) throw new Problem(400, "That amount is out of range in rupees");
    const baseShares = proportion(base, shares);
    const repeated = await asUser(userId, async (db) => {
      const me = await membership(db, tripId, userId);
      const made = await db.query(
        `INSERT INTO expenses (id, trip_id, paid_by, title, currency, amount_minor, base_amount_minor, mode, created_by, fx_rate_to_base)
         SELECT $1, $2, $3, $4, $8, $5, $9, $6, $7, $10 FROM trips WHERE id = $2
         ON CONFLICT (id) DO NOTHING`,
        [input.id, tripId, input.paidBy, input.title, input.amount, input.split.mode, me.id, input.currency, base, rate],
      );
      if (!made.rowCount) {
        // a retry is a success only if it is the very same bill
        const same = await db.query(
          `SELECT 1 FROM expenses e WHERE id = $1 AND trip_id = $2 AND amount_minor = $3 AND paid_by = $4 AND title = $5 AND mode = $6
             AND (SELECT jsonb_object_agg(member_id, share_minor) FROM expense_splits WHERE expense_id = e.id) = $7::jsonb
             AND currency = $8 AND fx_rate_to_base = $9::numeric`,
          [input.id, tripId, input.amount, input.paidBy, input.title, input.split.mode, JSON.stringify(shares), input.currency, rate],
        );
        if (!same.rowCount) throw new Problem(409, "A different bill was already saved with this id");
        return true;
      }
      await db.query(
        `INSERT INTO expense_splits (trip_id, expense_id, member_id, share_minor, base_share_minor)
         SELECT $1, $2, s.key::uuid, s.value::bigint, b.value::bigint FROM jsonb_each_text($3::jsonb) s JOIN jsonb_each_text($4::jsonb) b USING (key)`,
        [tripId, input.id, JSON.stringify(shares), JSON.stringify(baseShares)],
      );
      return false;
    });
    return c.json({ id: input.id }, repeated ? 200 : 201);
  })
  .post("/trips/:id/expenses/:expenseId/void", async (c) => {
    const tripId = param(c.req.param("id"));
    const expenseId = param(c.req.param("expenseId"));
    const userId = c.get("userId");
    await asUser(userId, async (db) => {
      const me = await membership(db, tripId, userId);
      const done = await db.query("UPDATE expenses SET voided_at = now(), voided_by = $3 WHERE id = $1 AND trip_id = $2 AND voided_at IS NULL", [
        expenseId, tripId, me.id,
      ]);
      if (!done.rowCount) throw notFound();
    });
    return c.body(null, 204);
  })
  .post("/trips/:id/settlements", async (c) => {
    const tripId = param(c.req.param("id"));
    const userId = c.get("userId");
    const input = await body(c, Settlement);
    if (input.from === input.to) throw new Problem(400, "Pick two different people");
    await asUser(userId, async (db) => {
      const me = await membership(db, tripId, userId);
      if (me.role !== "owner" && me.id !== input.from && me.id !== input.to) {
        throw new Problem(403, "Only the two people involved or the owner can record this");
      }
      const made = await db.query(
        `INSERT INTO settlements (id, trip_id, from_member, to_member, base_amount_minor)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
        [input.id, tripId, input.from, input.to, input.amount],
      );
      if (!made.rowCount) {
        const same = await db.query(
          "SELECT 1 FROM settlements WHERE id = $1 AND trip_id = $2 AND from_member = $3 AND to_member = $4 AND base_amount_minor = $5",
          [input.id, tripId, input.from, input.to, input.amount],
        );
        if (!same.rowCount) throw new Problem(409, "That payment id is already used");
      }
    });
    return c.json({ id: input.id }, 201); // a body, so the answer to a sealed request is sealed too
  });
