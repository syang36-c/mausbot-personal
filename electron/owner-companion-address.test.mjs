import { describe, expect, it } from "vitest";

import { createOwnerCompanionGateway, ownerCompanionAddress } from "./owner-companion-address.mjs";

describe("ownerCompanionAddress", () => {
  it("takes a bare HTTPS origin and nothing else", () => {
    expect(ownerCompanionAddress({ OMB_COMPANION_HOSTED_URL: " https://phone.example.net/ " })).toBe("https://phone.example.net");
    for (const value of [undefined, "", "http://phone.example.net", "https://phone.example.net/path", "https://user:pw@phone.example.net", "phone.example.net"]) {
      expect(ownerCompanionAddress({ OMB_COMPANION_HOSTED_URL: value })).toBeNull();
    }
  });
});

describe("createOwnerCompanionGateway", () => {
  it("publishes an owner address only while HTTPS is on and its gateway is running", async () => {
    const events = [];
    const gateway = createOwnerCompanionGateway({
      address: "https://phone.example.net",
      publish: async (url) => events.push(url),
      createGateway: () => ({
        start: async () => events.push("start"),
        invalidate: () => events.push("invalidate"),
        close: async () => events.push("close"),
      }),
    });
    const target = { pid: 1 };
    await gateway.sync(target, false);
    expect(events).not.toContain("start");
    events.length = 0;
    await gateway.sync(target, true);
    await gateway.sync(target, false);
    expect(events).toEqual(["start", "https://phone.example.net", "invalidate", "close", null]);
  });

  it("replaces the gateway of an earlier sidecar and closes on request", async () => {
    const events = [];
    const createGateway = ({ target }) => ({
      start: async () => void events.push(`start ${target.pid}`),
      invalidate: () => void events.push(`invalidate ${target.pid}`),
      close: async () => void events.push(`close ${target.pid}`),
    });
    const gateway = createOwnerCompanionGateway({ address: "https://phone.example.net", createGateway, publish: async () => {} });
    await gateway.sync({ pid: 1 }, true);
    await gateway.sync({ pid: 2 }, true);
    await gateway.close();
    await gateway.close();
    expect(events).toEqual(["start 1", "invalidate 1", "close 1", "start 2", "invalidate 2", "close 2"]);
  });
});
