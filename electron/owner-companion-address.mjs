import { createCompanionOriginGateway } from "./companion-origin-gateway.mjs";
import { normalizeManagedCompanionEndpoint } from "./managed-companion-tunnel.mjs";

/** `OMB_COMPANION_HOSTED_URL`: the HTTPS origin of the owner's own proxy or tunnel, which must forward to
 * `http://127.0.0.1:8812`. Phones get it as their first route in the pairing QR. */
export function ownerCompanionAddress(environment = process.env) {
  return normalizeManagedCompanionEndpoint(environment.OMB_COMPANION_HOSTED_URL) || null;
}

/** The loopback gateway to one sidecar's private origin; a new sidecar gets a new gateway. */
export function createOwnerCompanionGateway({ createGateway = createCompanionOriginGateway } = {}) {
  let gateway = null;
  const close = async () => {
    const closing = gateway;
    gateway = null;
    closing?.invalidate();
    await closing?.close();
  };
  return {
    async open(target) {
      await close();
      const next = createGateway({ target });
      await next.start();
      gateway = next;
    },
    close,
  };
}
