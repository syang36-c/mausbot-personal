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
  it("replaces the gateway of an earlier sidecar and closes on request", async () => {
    const events = [];
    const createGateway = ({ target }) => ({
      start: async () => void events.push(`start ${target.pid}`),
      invalidate: () => void events.push(`invalidate ${target.pid}`),
      close: async () => void events.push(`close ${target.pid}`),
    });
    const gateway = createOwnerCompanionGateway({ createGateway });
    await gateway.open({ pid: 1 });
    await gateway.open({ pid: 2 });
    await gateway.close();
    await gateway.close();
    expect(events).toEqual(["start 1", "invalidate 1", "close 1", "start 2", "invalidate 2", "close 2"]);
  });
});
