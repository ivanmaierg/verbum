import { describe, it, expect } from "bun:test";
import { ADDRESS_HEADER, addressGroup, addressKey, clientAddressGroup } from "../server/address";

describe("addressGroup", () => {
  it("an IPv4 address is its own group", () => {
    expect(addressGroup("203.0.113.7")).toBe("v4:203.0.113.7");
    expect(addressGroup(" 203.0.113.7 ")).toBe("v4:203.0.113.7");
  });

  it("an IPv6 address is the group of its /64 network", () => {
    expect(addressGroup("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("v6:2001:db8:1:2::/64");
    expect(addressGroup("2001:db8:1:2::1")).toBe("v6:2001:db8:1:2::/64");
    expect(addressGroup("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).toBe("v6:2001:db8:1:2::/64");
    expect(addressGroup("[2001:db8:1:2::1]")).toBe("v6:2001:db8:1:2::/64");
    expect(addressGroup("2001:db8:1:3::1")).toBe("v6:2001:db8:1:3::/64");
    expect(addressGroup("::1")).toBe("v6:0:0:0:0::/64");
    expect(addressGroup("fe80::1%en0")).toBe("v6:fe80:0:0:0::/64");
  });

  it("an IPv4-mapped IPv6 address is its IPv4 address", () => {
    expect(addressGroup("::ffff:203.0.113.7")).toBe("v4:203.0.113.7");
    expect(addressGroup("::ffff:cb00:7107")).toBe("v4:203.0.113.7");
  });

  it("text that is not an address has no group", () => {
    for (const text of ["", "localhost", "203.0.113", "203.0.113.256", "1.2.3.4.5", "2001:db8", "2001:db8:::1", "g::1", "1:2:3:4:5:6:7:8:9", "203.0.113.7; DROP"]) {
      expect(addressGroup(text)).toBeUndefined();
    }
  });
});

describe("clientAddressGroup", () => {
  it("on Vercel it reads the platform header only", () => {
    const headers = new Headers({ [ADDRESS_HEADER]: "203.0.113.7", "x-forwarded-for": "198.51.100.1", "x-real-ip": "198.51.100.2" });
    expect(clientAddressGroup(headers, true)).toBe("v4:203.0.113.7");
    expect(clientAddressGroup(new Headers({ "x-forwarded-for": "198.51.100.1" }), true)).toBeUndefined();
    expect(clientAddressGroup(new Headers({ [ADDRESS_HEADER]: "garbage" }), true)).toBeUndefined();
  });

  it("off Vercel (local dev) every visitor is the local machine", () => {
    expect(clientAddressGroup(new Headers({ [ADDRESS_HEADER]: "203.0.113.7" }), false)).toBe("v4:127.0.0.1");
  });
});

describe("addressKey", () => {
  it("is a keyed hash: the same group and secret give the same key; the address is not in it", () => {
    const key = addressKey("v4:203.0.113.7", "secret-a");
    expect(key).toBe(addressKey("v4:203.0.113.7", "secret-a"));
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(key).not.toContain("203");
    expect(key).not.toBe(addressKey("v4:203.0.113.7", "secret-b"));
    expect(key).not.toBe(addressKey("v4:203.0.113.8", "secret-a"));
  });
});
