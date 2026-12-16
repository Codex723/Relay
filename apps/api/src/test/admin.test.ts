import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { signAccessToken } from "../auth/tokens";
import { loadConfig } from "../config";
import { createDb } from "../db";
import { createDispatcher } from "../dispatch/dispatcher";
import { createFakePaystack } from "./fakePaystack";

// Integration: needs the migrated test database (CI). Unit coverage of the
// gate/mapping without a database is in src/admin/routes.test.ts.
const config = loadConfig({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? "" });
const db = createDb(config.DATABASE_URL);
const app = createApp({ db, config, dispatcher: createDispatcher({ db, config }), paystack: createFakePaystack().client });
const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const emails: string[] = [];
let vendorId: string;
let orderId: string;
let adminToken: string;
let customerToken: string;
let riderId: string;

beforeAll(async () => {
  const mkUser = async (label: string, role: "ADMIN" | "CUSTOMER" | "RIDER") => {
    const email = `test-admin-${label}-${run}@relay.test`;
    emails.push(email);
    return (
      await db
        .insertInto("users")
        .values({ name: `Admin Test ${label}`, email, phone: null, password_hash: await bcrypt.hash("a-long-test-password", 4), role })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  };
  const adminId = await mkUser("admin", "ADMIN");
  const customerId = await mkUser("customer", "CUSTOMER");
  riderId = await mkUser("rider", "RIDER");
  await db.insertInto("riders").values({ user_id: riderId, is_online: false }).execute();
  adminToken = signAccessToken({ id: adminId, role: "ADMIN" }, config);
  customerToken = signAccessToken({ id: customerId, role: "CUSTOMER" }, config);
  vendorId = (
    await db
      .insertInto("vendors")
      .values({ name: `Admin Test Vendor ${run}`, city: "ABUJA", address: "Test", lat: 9.0, lng: 7.4, is_open: true })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
  orderId = (
    await db
      .insertInto("orders")
      .values({
        customer_id: customerId,
        vendor_id: vendorId,
        status: "PENDING_PAYMENT",
        subtotal_kobo: 100000,
        delivery_fee_kobo: 80000,
        total_kobo: 180000,
        drop_address: "12 Test Street, Abuja",
        drop_lat: 9.01,
        drop_lng: 7.4,
        distance_m: 1112,
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
});

afterAll(async () => {
  await db.deleteFrom("orders").where("id", "=", orderId).execute();
  await db.deleteFrom("vendors").where("id", "=", vendorId).execute();
  await db.deleteFrom("riders").where("user_id", "=", riderId).execute();
  if (emails.length > 0) await db.deleteFrom("users").where("email", "in", emails).execute();
  await db.destroy();
});

describe("admin read-only API (integration)", () => {
  it("forbids non-admins", async () => {
    expect((await request(app).get("/admin/orders").set({ Authorization: `Bearer ${customerToken}` })).status).toBe(403);
  });
  it("lists the order for an admin, filtered by status, with no contact fields", async () => {
    const res = await request(app).get("/admin/orders?status=PENDING_PAYMENT&limit=100").set({ Authorization: `Bearer ${adminToken}` });
    expect(res.status).toBe(200);
    const found = res.body.orders.find((o: { id: string }) => o.id === orderId);
    expect(found).toMatchObject({ status: "PENDING_PAYMENT", totalKobo: 180000, riderId: null });
    expect(JSON.stringify(found)).not.toMatch(/password|email|phone/i);
  });
  it("lists riders with a null position when none was ever sent", async () => {
    const res = await request(app).get("/admin/riders").set({ Authorization: `Bearer ${adminToken}` });
    expect(res.status).toBe(200);
    expect(res.body.riders.find((r: { userId: string }) => r.userId === riderId)).toMatchObject({ isOnline: false, lat: null });
  });
});
