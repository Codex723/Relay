import { Router } from "express";
import { OrderStatus, type AdminOrderSummary, type AdminRiderSummary } from "@relay/shared";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import type { Config } from "../config";
import type { Database } from "../db";
import { asyncHandler } from "../http";

// Read-only operations view. There are deliberately no mutations here:
// order status changes must go through transitionOrder with their own
// rules and tests, and dispatch stays automatic. Admin accounts are
// still never created through the API (seed/operator only).
export const AdminOrdersQuery = z.object({
  status: OrderStatus.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function adminRouter(db: Database, config: Config): Router {
  const router = Router();
  router.use(requireAuth(config), requireRole("ADMIN"));

  router.get(
    "/orders",
    asyncHandler(async (req, res) => {
      const { status, limit } = AdminOrdersQuery.parse(req.query);
      let query = db
        .selectFrom("orders")
        .innerJoin("vendors", "vendors.id", "orders.vendor_id")
        .innerJoin("users", "users.id", "orders.customer_id")
        .select([
          "orders.id",
          "orders.status",
          "users.name as customer_name",
          "vendors.name as vendor_name",
          "orders.rider_id",
          "orders.total_kobo",
          "orders.drop_address",
          "orders.dispatch_attempts",
          "orders.dispatch_alerted_at",
          "orders.created_at",
          "orders.updated_at",
        ]);
      if (status) query = query.where("orders.status", "=", status);
      const rows = await query.orderBy("orders.created_at", "desc").limit(limit).execute();
      const orders: AdminOrderSummary[] = rows.map((o) => ({
        id: o.id,
        status: o.status,
        customerName: o.customer_name,
        vendorName: o.vendor_name,
        riderId: o.rider_id,
        totalKobo: o.total_kobo,
        dropAddress: o.drop_address,
        dispatchAttempts: o.dispatch_attempts,
        dispatchAlertedAt: o.dispatch_alerted_at?.toISOString() ?? null,
        createdAt: o.created_at.toISOString(),
        updatedAt: o.updated_at.toISOString(),
      }));
      res.json({ orders });
    }),
  );

  router.get(
    "/riders",
    asyncHandler(async (_req, res) => {
      const rows = await db
        .selectFrom("riders")
        .innerJoin("users", "users.id", "riders.user_id")
        .select([
          "riders.user_id",
          "users.name",
          "riders.is_online",
          "riders.vehicle_type",
          "riders.current_lat",
          "riders.current_lng",
          "riders.last_seen_at",
        ])
        .orderBy("riders.is_online", "desc")
        .orderBy("users.name")
        .limit(200)
        .execute();
      const riders: AdminRiderSummary[] = rows.map((r) => ({
        userId: r.user_id,
        name: r.name,
        isOnline: r.is_online,
        vehicleType: r.vehicle_type,
        // pg returns numeric as a string; null stays null, never 0.
        lat: r.current_lat === null ? null : Number(r.current_lat),
        lng: r.current_lng === null ? null : Number(r.current_lng),
        lastSeenAt: r.last_seen_at?.toISOString() ?? null,
      }));
      res.json({ riders });
    }),
  );

  return router;
}
