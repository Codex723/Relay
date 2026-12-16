"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { AdminOrderSummary, AdminRiderSummary } from "@relay/shared";
import { EmptyState, Skeleton } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { formatNaira } from "@/lib/money";

// Read-only operations screen, backed only by /admin/orders and
// /admin/riders (ADMIN role, enforced by the API). No mutations: order
// status changes have their own rules, and dispatch stays automatic.
export default function AdminPage() {
  const { status, user, client } = useAuth();
  const router = useRouter();
  const [orders, setOrders] = useState<AdminOrderSummary[] | null>(null);
  const [riders, setRiders] = useState<AdminRiderSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = status === "authed" && user?.role === "ADMIN";

  const load = useCallback(async () => {
    try {
      const [o, r] = await Promise.all([
        client.get<{ orders: AdminOrderSummary[] }>("/admin/orders?limit=50"),
        client.get<{ riders: AdminRiderSummary[] }>("/admin/riders"),
      ]);
      setOrders(o.orders);
      setRiders(r.riders);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the operations view.");
      setOrders((prev) => prev ?? []);
    }
  }, [client]);

  useEffect(() => {
    if (status === "anon") router.replace("/login?next=/admin");
    if (!isAdmin) return;
    void load();
    const t = setInterval(() => void load(), 10000);
    return () => clearInterval(t);
  }, [status, isAdmin, router, load]);

  if (status === "loading" || (isAdmin && orders === null)) return <Skeleton className="h-48" />;
  if (status === "authed" && !isAdmin) {
    return (
      <EmptyState title="Admins only">
        <p>This screen is for admin accounts. Your account is a {user?.role.toLowerCase()} account.</p>
        <Link href="/vendors" className="btn-primary mt-6">Browse vendors</Link>
      </EmptyState>
    );
  }
  if (!isAdmin || orders === null) return <Skeleton className="h-48" />;

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="font-display text-4xl tracking-wide sm:text-6xl">Operations</h1>
      <p className="mt-2 text-muted">Read-only. Latest 50 orders and rider presence, refreshed every 10 seconds.</p>
      {error && <p role="alert" className="mt-4 text-danger">{error}</p>}

      <section className="mt-8" aria-label="Orders">
        <h2 className="font-display text-2xl tracking-wide">Orders</h2>
        {orders.length === 0 ? (
          <p className="mt-3 text-muted">No orders yet.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {orders.map((o) => (
              <li key={o.id} className="glass p-4">
                <p className="font-semibold">
                  {o.vendorName} → {o.dropAddress}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {o.status.replaceAll("_", " ").toLowerCase()} · {formatNaira(o.totalKobo)} · customer {o.customerName} ·{" "}
                  {o.riderId ? "rider assigned" : "no rider"} · dispatch attempts {o.dispatchAttempts} ·{" "}
                  {new Date(o.createdAt).toLocaleString()}
                </p>
                {o.dispatchAlertedAt && (
                  <p className="mt-1 text-sm text-danger">
                    Dispatch gave up {new Date(o.dispatchAlertedAt).toLocaleString()} — needs a human.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-10" aria-label="Riders">
        <h2 className="font-display text-2xl tracking-wide">Riders</h2>
        {riders.length === 0 ? (
          <p className="mt-3 text-muted">No riders yet.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {riders.map((r) => (
              <li key={r.userId} className="glass p-4">
                <p className="font-semibold">{r.name}</p>
                <p className="mt-1 text-sm text-muted">
                  {r.isOnline ? "online" : "offline"}
                  {r.vehicleType ? ` · ${r.vehicleType}` : ""}
                  {r.lastSeenAt ? ` · last seen ${new Date(r.lastSeenAt).toLocaleString()}` : " · never sent a position"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
