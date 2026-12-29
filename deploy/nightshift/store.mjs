// Seat holds and tickets: Postgres in the cluster, memory in the tests.
// `place` is the seat for real customers. Rehearsal customers get a place of their own,
// so they never take a seat from a person.

import { Failure, log, setting, span } from "./service.mjs";

function memory() {
  const holds = new Map();
  const tickets = new Map();
  const list = () => [...holds.values()];
  return {
    map: async (now) => {
      const real = list().filter((h) => h.place === h.seat);
      return { taken: real.filter((h) => h.sold).map((h) => h.seat), held: real.filter((h) => !h.sold && h.expires > now).map((h) => h.seat) };
    },
    heldBy: async (shopper, now) => list().find((h) => h.shopper === shopper && !h.sold && h.expires > now),
    hold: async (h, now) => {
      const old = holds.get(h.place);
      if (old && (old.sold || old.expires > now)) return null;
      holds.set(h.place, { ...h, sold: null });
      return holds.get(h.place);
    },
    find: async (hold) => list().find((h) => h.hold === hold),
    release: async (hold, shopper) => {
      const h = list().find((x) => x.hold === hold && x.shopper === shopper && !x.sold);
      return !!h && holds.delete(h.place);
    },
    sell: async (hold, ticket) => {
      const h = list().find((x) => x.hold === hold && !x.sold);
      if (h) h.sold = ticket;
      return !!h;
    },
    issue: async (hold, data) => tickets.get(hold) ?? (tickets.set(hold, data), data),
  };
}

function postgres() {
  let ready;
  const connect = async () => {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({
      host: process.env.DB_HOST,
      user: "nightshift",
      database: "nightshift",
      password: setting("DB_PASSWORD"),
      max: 5,
      connectionTimeoutMillis: 1000,
      query_timeout: 1000,
    });
    pool.on("error", (e) => log("error", "Database connection lost: " + e.message));
    // Two services start together, so take a lock while creating the tables.
    await pool.query(`BEGIN; SELECT pg_advisory_xact_lock(1);
      CREATE TABLE IF NOT EXISTS holds (place text PRIMARY KEY, seat text NOT NULL, hold text UNIQUE NOT NULL, shopper text NOT NULL,
        booking text NOT NULL, created float8 NOT NULL, expires float8 NOT NULL, sold text);
      CREATE INDEX IF NOT EXISTS holds_shopper ON holds (shopper);
      CREATE TABLE IF NOT EXISTS tickets (hold text PRIMARY KEY, data jsonb NOT NULL); COMMIT`).catch((e) => {
      void pool.end().catch(() => {});
      throw e;
    });
    // Forget old rehearsal customers. Real seats have place = seat.
    const tidy = () => pool.query("DELETE FROM holds WHERE place <> seat AND created < $1", [Date.now() - 900000]).catch(() => {});
    setInterval(tidy, 300000).unref();
    return pool;
  };
  const query = async (what, sql, values) => {
    const s = span("postgres " + what, 3);
    let failed = true;
    try {
      ready ??= connect();
      const { rows } = await (await ready).query(sql, values);
      failed = false;
      return rows;
    } catch (e) {
      if (failed && !(await ready?.catch(() => null))) ready = undefined; // connect again next time
      log("error", `Database ${what} failed: ${e.code || e.message}`);
      throw new Failure(503, "The database did not answer");
    } finally {
      s.end(failed, { "db.system": "postgresql" });
    }
  };
  return {
    map: async (now) => {
      const rows = await query("read map", "SELECT seat, sold FROM holds WHERE place = seat AND (sold IS NOT NULL OR expires > $1)", [now]);
      return { taken: rows.filter((r) => r.sold).map((r) => r.seat), held: rows.filter((r) => !r.sold).map((r) => r.seat) };
    },
    heldBy: async (shopper, now) => (await query("find hold", "SELECT * FROM holds WHERE shopper = $1 AND sold IS NULL AND expires > $2", [shopper, now]))[0],
    // One statement, so two customers can never hold the same seat.
    hold: async (h, now) =>
      (
        await query(
          "hold seat",
          `INSERT INTO holds (place, seat, hold, shopper, booking, created, expires) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (place) DO UPDATE SET hold = $3, shopper = $4, booking = $5, created = $6, expires = $7
           WHERE holds.sold IS NULL AND holds.expires <= $8 RETURNING *`,
          [h.place, h.seat, h.hold, h.shopper, h.booking, h.created, h.expires, now],
        )
      )[0],
    find: async (hold) => (await query("find hold", "SELECT * FROM holds WHERE hold = $1", [hold]))[0],
    release: async (hold, shopper) => (await query("release seat", "DELETE FROM holds WHERE hold = $1 AND shopper = $2 AND sold IS NULL RETURNING hold", [hold, shopper])).length > 0,
    sell: async (hold, ticket) => (await query("sell seat", "UPDATE holds SET sold = $2 WHERE hold = $1 AND sold IS NULL RETURNING hold", [hold, ticket])).length > 0,
    issue: async (hold, data) =>
      ((await query("save ticket", "INSERT INTO tickets VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING data", [hold, data]))[0] ??
        (await query("find ticket", "SELECT data FROM tickets WHERE hold = $1", [hold]))[0]).data,
  };
}

export const store = process.env.DB_HOST ? postgres() : memory();
