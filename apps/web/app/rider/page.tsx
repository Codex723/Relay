"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RiderOfferView, RiderOrderView } from "@relay/shared";
import { EmptyState, Skeleton } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { formatKm, formatNaira } from "@/lib/money";

// Rider screen, backed only by the existing /rider API (no sample data).
// It uses the API's polling endpoints, so it still works if the live socket
// connection drops. The API has no "read my presence" endpoint, so online
// state is only known after the rider acts on this screen.

function currentPosition(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("This browser cannot share a location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => reject(new Error("Location was not shared. Allow location access to go online — dispatch needs a real position.")),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}

function OrderCard({ order }: { order: RiderOrderView }) {
  return (
    <div>
      <p className="text-sm text-muted">Pick up from</p>
      <p className="font-semibold">{order.vendorName}</p>
      {order.vendorAddress && <p className="text-sm text-muted">{order.vendorAddress}</p>}
      <p className="mt-4 text-sm text-muted">Deliver to</p>
      <p className="font-semibold">{order.dropAddress}</p>
      <ul className="mt-4 space-y-1 text-sm text-muted">
        {order.items.map((i) => (
          <li key={i.name}>{i.quantity} × {i.name}</li>
        ))}
      </ul>
      <p className="mt-4 text-sm">
        {formatKm(order.distanceM)} · delivery fee {formatNaira(order.deliveryFeeKobo)} · status {order.status.replaceAll("_", " ").toLowerCase()}
      </p>
    </div>
  );
}

export default function RiderPage() {
  const { status, user, client } = useAuth();
  const router = useRouter();
  const [offer, setOffer] = useState<RiderOfferView | null>(null);
  const [current, setCurrent] = useState<RiderOrderView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lastSent = useRef(0);

  const isRider = status === "authed" && user?.role === "RIDER";

  const load = useCallback(async () => {
    try {
      const [o, c] = await Promise.all([
        client.get<{ offer: RiderOfferView | null }>("/rider/offers/current"),
        client.get<{ order: RiderOrderView | null }>("/rider/orders/current"),
      ]);
      setOffer(o.offer);
      setCurrent(c.order);
      setLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load rider work.");
      setLoaded(true);
    }
  }, [client]);

  useEffect(() => {
    if (status === "anon") router.replace("/login?next=/rider");
    if (!isRider) return;
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [status, isRider, router, load]);

  // While online, send real position updates at most every 10 seconds.
  useEffect(() => {
    if (!isRider || online !== true || !("geolocation" in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (Date.now() - lastSent.current < 10000) return;
        lastSent.current = Date.now();
        void client.post("/rider/location", { lat: p.coords.latitude, lng: p.coords.longitude }).catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [isRider, online, client]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading" || (isRider && !loaded)) return <Skeleton className="h-48" />;
  if (status === "authed" && !isRider) {
    return (
      <EmptyState title="Riders only">
        <p>This screen is for rider accounts. Your account is a {user?.role.toLowerCase()} account.</p>
        <Link href="/vendors" className="btn-primary mt-6">Browse vendors</Link>
      </EmptyState>
    );
  }
  if (!isRider) return <Skeleton className="h-48" />;

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-4xl tracking-wide sm:text-6xl">Rider</h1>
      <p className="mt-2 text-muted">
        {online === true ? "You are online. Offers appear here automatically." : online === false ? "You are offline." : "Go online with your real location to receive offers."}
      </p>
      {error && <p role="alert" className="mt-4 text-danger">{error}</p>}

      <div className="mt-6 flex flex-wrap gap-3">
        {online !== true ? (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void act(async () => { await client.post("/rider/online", await currentPosition()); setOnline(true); })}>
            Go online
          </button>
        ) : (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void act(async () => { await client.post("/rider/offline"); setOnline(false); })}>
            Go offline
          </button>
        )}
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void load()}>Refresh</button>
      </div>

      {current ? (
        <section className="glass mt-8 p-6" aria-label="Current delivery">
          <h2 className="font-display text-2xl tracking-wide">Current delivery</h2>
          <div className="mt-4"><OrderCard order={current} /></div>
          <div className="mt-6 flex flex-wrap gap-3">
            {current.status === "ASSIGNED" && (
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void act(async () => { await client.post(`/rider/orders/${current.id}/status`, { status: "PICKED_UP" }); })}>
                Picked up
              </button>
            )}
            {current.status === "PICKED_UP" && (
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void act(async () => { await client.post(`/rider/orders/${current.id}/status`, { status: "DELIVERED" }); })}>
                Delivered
              </button>
            )}
          </div>
        </section>
      ) : offer ? (
        <section className="glass mt-8 p-6" aria-label="Delivery offer">
          <h2 className="font-display text-2xl tracking-wide">New offer</h2>
          <p className="mt-1 text-sm text-muted">Expires {new Date(offer.expiresAt).toLocaleTimeString()}</p>
          <div className="mt-4"><OrderCard order={offer.order} /></div>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void act(async () => { await client.post(`/rider/offers/${offer.offerId}/accept`); })}>
              Accept
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => void act(async () => { await client.post(`/rider/offers/${offer.offerId}/decline`); })}>
              Decline
            </button>
          </div>
        </section>
      ) : (
        <div className="mt-8">
          <EmptyState title="No work right now">
            <p>No current offer or delivery. This screen checks again every few seconds.</p>
          </EmptyState>
        </div>
      )}
    </div>
  );
}
