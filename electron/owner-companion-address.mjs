import { createCompanionOriginGateway } from "./companion-origin-gateway.mjs";
import { normalizeManagedCompanionEndpoint } from "./managed-companion-tunnel.mjs";

/** `OMB_COMPANION_HOSTED_URL`: the HTTPS origin of the owner's own proxy or tunnel, which must forward to
 * `http://127.0.0.1:8812`. Phones get it as their first route in the pairing QR. */
export function ownerCompanionAddress(environment = process.env) {
  return normalizeManagedCompanionEndpoint(environment.OMB_COMPANION_HOSTED_URL) || null;
}

/** The loopback gateway to one sidecar's private origin; a new sidecar gets a new gateway. */
export function createOwnerCompanionGateway({ address, publish, createGateway = createCompanionOriginGateway }) {
  let gateway = null;
  let current = null;
  let transition = Promise.resolve();
  function sync(target, enabled) {
    const work = transition.then(async () => {
      const next = enabled ? target : null;
      if (current !== next) {
        gateway?.invalidate();
        await gateway?.close();
        gateway = null;
        current = null;
        if (next) {
          const opening = createGateway({ target: next });
          await opening.start();
          gateway = opening;
          current = next;
        }
      }
      await publish(current ? address : null);
    });
    transition = work.catch(() => {});
    return work;
  }
  return { sync, close: () => sync(null, false) };
}
