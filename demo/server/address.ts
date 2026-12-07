// The address of the visitor, and the key that stands for it in the store.
// A raw address is never stored: the store holds a keyed hash (HMAC-SHA256),
// and every entry has an expiry.

import { createHmac } from "node:crypto";

// On Vercel the platform sets this header itself and overwrites any value the
// client sent, so it cannot be spoofed. (x-forwarded-for has the same value,
// but a proxy in front of Vercel could change it.)
export const ADDRESS_HEADER = "x-vercel-forwarded-for";

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function parseIpv4(text: string): string | undefined {
  const m = IPV4.exec(text);
  if (m === null) return undefined;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts.join(".") : undefined;
}

// The 8 groups of an IPv6 address, or undefined when `text` is not one.
function parseIpv6(text: string): number[] | undefined {
  let source = text;
  // An IPv4 tail ("::ffff:1.2.3.4") becomes two groups.
  const lastColon = source.lastIndexOf(":");
  const tail = source.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = parseIpv4(tail);
    if (v4 === undefined) return undefined;
    const [a, b, c, d] = v4.split(".").map(Number) as [number, number, number, number];
    source = `${source.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = source.split("::");
  if (halves.length > 2) return undefined;
  const groupsOf = (part: string) => (part === "" ? [] : part.split(":"));
  const head = groupsOf(halves[0]!);
  const rest = halves.length === 2 ? groupsOf(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const all = [...head, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => "0"), ...rest];
  if (!all.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return undefined;
  return all.map((g) => Number.parseInt(g, 16));
}

// addressGroup — the unit a limit applies to: an IPv4 address as it is, or
// the /64 network of an IPv6 address (one home or one phone holds a whole
// /64, so every address in it is one person). An IPv4-mapped IPv6 address
// is its IPv4 address. undefined when `text` is not an address.
export function addressGroup(text: string): string | undefined {
  const trimmed = text.trim().replace(/^\[|\]$/g, "");
  const v4 = parseIpv4(trimmed);
  if (v4 !== undefined) return `v4:${v4}`;
  const groups = parseIpv6(trimmed.split("%")[0]!);
  if (groups === undefined) return undefined;
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) return `v4:${groups[6]! >> 8}.${groups[6]! & 255}.${groups[7]! >> 8}.${groups[7]! & 255}`;
  return `v6:${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

// clientAddressGroup — the visitor's address group from the request headers.
// On Vercel the platform header is required: without it the request is
// refused (undefined). Off Vercel (the local dev server) every visitor is
// the local machine.
export function clientAddressGroup(headers: Headers, onVercel: boolean): string | undefined {
  if (!onVercel) return "v4:127.0.0.1";
  const value = headers.get(ADDRESS_HEADER);
  if (value === null) return undefined;
  // The platform sets one address; if a list ever appears, the first entry
  // is the client.
  return addressGroup(value.split(",")[0]!);
}

// addressKey — the keyed hash that stands for an address group in the store.
export function addressKey(group: string, secret: string): string {
  return createHmac("sha256", secret).update(`address:v1:${group}`).digest("base64url");
}
