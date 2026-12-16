import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { signAccessToken } from "../auth/tokens";
import { loadConfig } from "../config";
import type { Database } from "../db";
import { errorHandler } from "../http";
import { adminRouter } from "./routes";

// Unit tests only: the database is a chainable stub returning canned rows,
// so these prove the role gate, query validation and row mapping without
// a live PostgreSQL. Real SQL is covered by src/test/admin.test.ts in CI,
// where a migrated test database exists.
const config = loadConfig({ ...process.env, DATABASE_URL: "postgres://unused:unused@localhost:5432/unused" });
const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const RIDER_ID = "22222222-2222-4222-8222-222222222222";
const rows: Record<string, unknown[]> = {
  orders: [
    {
      id: ORDER_ID,
      status: "SEARCHING_RIDER",
      customer_name: "Ada",
      vendor_name: "Test Vendor",
      rider_id: null,
      total_kobo: 123400,
      drop_address: "12 Test Street",
      dispatch_attempts: 3,
      dispatch_alerted_at: new Date("2026-12-15T10:00:00Z"),
      created_at: new Date("2026-12-15T09:00:00Z"),
      updated_at: new Date("2026-12-15T10:00:00Z"),
    },
  ],
  riders: [
    {
      user_id: RIDER_ID,
      name: "Rider One",
      is_online: false,
      vehicle_type: null,
      current_lat: null,
      current_lng: "7.400000",
      last_seen_at: null,
    },
  ],
};
let dbCalls = 0;
function stubDb(): Database {
  const chain = (table: string): unknown =>
    new Proxy(
      {},
      {
        get: (_t, prop) =>
          prop === "execute" ? async () => rows[table] ?? [] : () => chain(table),
      },
    );
  return {
    selectFrom: (table: string) => {
      dbCalls++;
      return chain(table);
    },
  } as unknown as Database;
}
const app = express();
app.use("/admin", adminRouter(stubDb(), config));
app.use(errorHandler);
const token = (role: "ADMIN" | "CUSTOMER" | "RIDER") =>
  signAccessToken({ id: RIDER_ID, role }, config);
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe("admin router (unit, stubbed db)", () => {
  it("rejects unauthenticated, customer and rider callers before touching the db", async () => {
    dbCalls = 0;
    expect((await request(app).get("/admin/orders")).status).toBe(401);
    expect((await request(app).get("/admin/orders").set(bearer(token("CUSTOMER")))).status).toBe(403);
    expect((await request(app).get("/admin/riders").set(bearer(token("RIDER")))).status).toBe(403);
    expect(dbCalls).toBe(0);
  });
  it("maps order rows, keeping the dispatch alert and no contact fields", async () => {
    const res = await request(app).get("/admin/orders?status=SEARCHING_RIDER&limit=10").set(bearer(token("ADMIN")));
    expect(res.status).toBe(200);
    expect(res.body.orders[0]).toMatchObject({
      id: ORDER_ID,
      status: "SEARCHING_RIDER",
      customerName: "Ada",
      riderId: null,
      dispatchAlertedAt: "2026-12-15T10:00:00.000Z",
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|email|phone/i);
  });
  it("keeps a missing rider position null instead of 0", async () => {
    const res = await request(app).get("/admin/riders").set(bearer(token("ADMIN")));
    expect(res.status).toBe(200);
    expect(res.body.riders[0]).toMatchObject({ lat: null, lng: 7.4, lastSeenAt: null });
  });
  it("rejects an unknown status and an oversized limit", async () => {
    expect((await request(app).get("/admin/orders?status=BOGUS").set(bearer(token("ADMIN")))).status).toBe(400);
    expect((await request(app).get("/admin/orders?limit=5000").set(bearer(token("ADMIN")))).status).toBe(400);
  });
});
