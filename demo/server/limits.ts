// The limits: sessions per address, sessions for the whole site, and the
// request rate of the Bible API proxy.
//
// A session takes a place in four sets, in this order: active for its
// address, the day of its address, active for the site, the day of the site.
// Each step is "take the place, then count" in one atomic store operation.
// When the count is over the limit the place is given back, with every place
// taken before it. Two requests that race can both be refused; they can
// never both be admitted over a limit.

import {
  DAY_SECONDS,
  MAX_ACTIVE_SESSIONS,
  MAX_ACTIVE_SESSIONS_PER_ADDRESS,
  MAX_SESSIONS_PER_ADDRESS_PER_DAY,
  MAX_SESSIONS_PER_DAY,
  PROXY_BURST,
  PROXY_SUSTAINED,
  SESSION_SECONDS,
  UPSTREAM_PER_MINUTE,
  type LimitCode,
} from "./config";
import type { Store } from "./store";

// A session that never reported its end stops counting as active this long
// after it started: its time limit, plus the time a sandbox takes to stop.
const ACTIVE_SECONDS = SESSION_SECONDS + 30;

const keys = (address: string) => ({
  addressActive: `demo:active:address:${address}`,
  addressDay: `demo:day:address:${address}`,
  siteActive: "demo:active:site",
  siteDay: "demo:day:site",
});

export type Admission = { readonly ok: true } | { readonly ok: false; readonly code: LimitCode };

// admit — takes the places of session `sessionId` for the address key
// `address`, or says which limit refused it.
export async function admit(store: Store, address: string, sessionId: string, now: number): Promise<Admission> {
  const k = keys(address);
  const steps: ReadonlyArray<{ key: string; max: number; seconds: number; code: LimitCode }> = [
    { key: k.addressActive, max: MAX_ACTIVE_SESSIONS_PER_ADDRESS, seconds: ACTIVE_SECONDS, code: "address-active" },
    { key: k.addressDay, max: MAX_SESSIONS_PER_ADDRESS_PER_DAY, seconds: DAY_SECONDS, code: "address-day" },
    { key: k.siteActive, max: MAX_ACTIVE_SESSIONS, seconds: ACTIVE_SECONDS, code: "site-active" },
    { key: k.siteDay, max: MAX_SESSIONS_PER_DAY, seconds: DAY_SECONDS, code: "site-day" },
  ];
  // Gives back every place of this session. Each release is tried even when
  // another one fails; a place that cannot be given back expires by itself.
  const giveBack = () => Promise.allSettled(steps.map((step) => store.release(step.key, sessionId)));
  try {
    for (const step of steps) {
      const size = await store.reserve(step.key, sessionId, now, now - step.seconds * 1000, step.seconds);
      if (size > step.max) {
        await giveBack();
        return { ok: false, code: step.code };
      }
    }
  } catch (error) {
    // The store failed partway (a timeout, an error). A place may be taken
    // even when its call failed, so every place is given back.
    await giveBack();
    throw error;
  }
  return { ok: true };
}

// endSession — the session is over (or its sandbox did not start): its
// address and the site can start another one. The session still counts in
// the day. A start that failed counts too: a sandbox creation is billed even
// when a later step fails, so a broken snapshot cannot be retried without
// limit.
export async function endSession(store: Store, address: string, sessionId: string): Promise<void> {
  const k = keys(address);
  await Promise.allSettled([store.release(k.addressActive, sessionId), store.release(k.siteActive, sessionId)]);
}


export type Allowed = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

// One fixed window: at most `max` requests of `subject` in each window.
async function withinWindow(
  store: Store,
  subject: string,
  window: { readonly windowSeconds: number; readonly max: number },
  now: number,
): Promise<Allowed> {
  const seconds = Math.floor(now / 1000);
  const index = Math.floor(seconds / window.windowSeconds);
  const used = await store.count(`demo:rate:${subject}:${window.windowSeconds}:${index}`, window.windowSeconds * 2);
  if (used <= window.max) return { ok: true };
  return { ok: false, retryAfterSeconds: (index + 1) * window.windowSeconds - seconds };
}

// proxyAllowed — one more request of `subject` (a session, or an address)
// to the Bible API proxy: a small burst, and a sustained rate.
export async function proxyAllowed(store: Store, subject: string, now: number, factor = 1): Promise<Allowed> {
  const burst = await withinWindow(store, subject, { ...PROXY_BURST, max: PROXY_BURST.max * factor }, now);
  if (!burst.ok) return burst;
  return withinWindow(store, subject, { ...PROXY_SUSTAINED, max: PROXY_SUSTAINED.max * factor }, now);
}

// upstreamAllowed — one more request from the whole site to the Bible API.
export function upstreamAllowed(store: Store, now: number): Promise<Allowed> {
  return withinWindow(store, "upstream", { windowSeconds: 60, max: UPSTREAM_PER_MINUTE }, now);
}
