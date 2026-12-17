import { isLoopbackHost } from "../../shared/private-host";
import type { PrivateNetwork } from "./devices";

/** Where another device can reach this computer, as GET /api/share/addresses lists it. */
export interface ListedAddress {
  kind: "tailnet" | "https";
  origin: string;
}

export interface ShareAddresses {
  port: number;
  addresses: ListedAddress[];
}

/** One choice in the address picker. `turnOn`: the private network is ready here but other computers may not open
 * this one there yet; making the link turns that on first. */
export interface ShareOption {
  kind: "tailnet" | "https";
  origin: string | null;
  /** What the person reads: a computer name or an address, never a scheme. */
  host: string;
  turnOn?: true;
}

const hostOf = (origin: string): string => {
  try {
    const url = new URL(origin);
    return url.port ? `${url.hostname}:${url.port}` : url.hostname;
  } catch {
    return origin;
  }
};

export function shareOptions(listed: ShareAddresses | null, network: PrivateNetwork | null): ShareOption[] {
  const tailnet = listed?.addresses.find((address) => address.kind === "tailnet");
  const options: ShareOption[] = [];
  if (tailnet) options.push({ kind: "tailnet", origin: tailnet.origin, host: hostOf(tailnet.origin) });
  else if (network?.state === "ready" && !network.shared && network.name) options.push({ kind: "tailnet", origin: null, host: network.name.replace(/\.$/, ""), turnOn: true });
  const https = listed?.addresses.find((address) => address.kind === "https");
  if (https) options.push({ kind: "https", origin: https.origin, host: hostOf(https.origin) });
  return options;
}

export const optionKey = (option: ShareOption): string => `${option.kind}:${option.origin ?? option.host}`;

export function customOrigin(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : null;
  let url: URL;
  try {
    url = new URL(withScheme ?? `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return null;
  if (isLoopbackHost(url.hostname)) return null;
  return url.origin;
}

/** Why a typed address can't be used, for the line under the field. */
export function customProblem(input: string): "loopback" | "invalid" | null {
  if (!input.trim() || customOrigin(input)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim()) ? input.trim() : `http://${input.trim()}`);
    if (isLoopbackHost(url.hostname)) return "loopback";
  } catch {
    return "invalid";
  }
  return "invalid";
}
