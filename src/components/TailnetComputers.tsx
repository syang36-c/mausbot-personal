import { useEffect, useState } from "react";
import { Copy, Check, Globe } from "lucide-react";
import { copyText, type CopyFeedback } from "@/lib/copy-text";
import { companionBridge } from "@/lib/companion-bridge";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { productName } from "../lib/brand";
import type { TailnetShareState } from "../lib/companion-types";
import { deriveTailscalePairingStatus, type TailscalePairingStatus } from "./PhoneDevicesSection";
import { usePhoneSetupController, type CompanionState, type PhoneSetupController } from "./PhoneSetupFlow";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { ServerPairingCard } from "./ServerPairingCard";
import { SettingRow, SettingsGroup, SettingsRows, Switch } from "./SettingsPrimitives";

/** Validates a non-loopback public `https://` origin (such as a Cloudflare Tunnel custom domain). */
export function normalizeHttpsPublicOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host.startsWith("127.") || host === "::1" || host === "[::1]" || host === "0.0.0.0") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/** What the row says about the share right now; null while it is off. */
export function tailnetShareLine(share: TailnetShareState | undefined): string | null {
  if (!share?.on) return null;
  if (!share.origin) return t("devices.computers.waiting", { app: productName() });
  return t(share.https ? "devices.computers.https" : "devices.computers.http", { address: share.origin });
}

/** Why Tailscale is not ready, in the Tailscale check's own words; null while it is off, or on and fine. */
function tailscaleTrouble(status: TailscalePairingStatus): string | null {
  if (status.kind !== "not-installed" && status.kind !== "signed-out" && status.kind !== "magicdns") return null;
  return status.detail ? `${status.title} ${status.detail}` : status.title;
}

/** Your other computers: lets them open this one over HTTPS custom domain or Tailscale, and makes them a pairing link. */
export function TailnetComputers({
  c,
  state,
  blocked,
  simple,
  status,
  initialPublicUrl = null,
  canManageTailscale = true,
}: {
  c: PhoneSetupController;
  state: CompanionState;
  blocked: string | null;
  simple: boolean;
  status: TailscalePairingStatus;
  initialPublicUrl?: string | null;
  canManageTailscale?: boolean;
}) {
  const [fetchedPublicUrl, setFetchedPublicUrl] = useState<string | null>(initialPublicUrl);
  const [copiedUrl, setCopiedUrl] = useState<CopyFeedback>("idle");

  useEffect(() => {
    if (blocked) return;
    let cancelled = false;
    void api<{ publicUrl?: string | null }>("/api/auth/pairing", { background: true })
      .then((res) => {
        if (!cancelled && typeof res?.publicUrl === "string") {
          setFetchedPublicUrl(res.publicUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [blocked]);

  const on = state.routes?.tailscale?.on === true && state.routes.tailscale.computers === true;
  const trouble = tailscaleTrouble(status);
  // On with nothing answering: Tailscale's own reason says what to fix; "isn't connected yet" is only for when it gives none.
  const line = on && !(trouble && !state.tailnetShare?.origin) ? tailnetShareLine(state.tailnetShare) : null;
  const tailscaleAddress = on ? state.tailnetShare?.origin ?? null : null;
  const httpsPublicUrl = blocked ? null : normalizeHttpsPublicOrigin(fetchedPublicUrl ?? initialPublicUrl);
  const effectiveAddress = tailscaleAddress ?? httpsPublicUrl;

  return (
    <>
      {httpsPublicUrl && !tailscaleAddress && (
        <SettingsGroup block="https-domain">
          <SettingsRows>
            <SettingRow
              title={httpsPublicUrl}
              subtitle={t("devicesPage.atelierLine", { url: `${httpsPublicUrl}/?atelier=1` })}
            >
              <span data-https-remote-domain={httpsPublicUrl} className="inline-flex items-center gap-2">
                <Globe size={15} aria-hidden="true" className="text-success" />
                <button
                  type="button"
                  onClick={() => {
                    void copyText(httpsPublicUrl).then((res) => {
                      if (res !== "empty") setCopiedUrl(res);
                    });
                  }}
                  className="ui-button inline-flex items-center gap-1.5"
                >
                  {copiedUrl === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  <span>{t(copiedUrl === "copied" ? "remote.serverPairing.copied" : "remote.serverPairing.copyLink")}</span>
                </button>
              </span>
            </SettingRow>
          </SettingsRows>
        </SettingsGroup>
      )}
      {canManageTailscale && (
        <SettingsGroup block="computers">
          <SettingsRows>
            <SettingRow title={t("devices.computers.title")} subtitle={t("devices.computers.detail")}
              message={line || trouble || blocked ? <span data-tailnet-share={line ? "" : undefined} data-tailnet-trouble={!line && trouble ? status.kind : undefined} className="break-words" aria-live="polite">{line ?? trouble ?? blocked}</span> : undefined}>
              <span data-route-row="tailscale-computers" className="contents">
                {!on && status.kind === "not-installed" && <a href="https://tailscale.com/download" target="_blank" rel="noreferrer" className="ui-button">{t("remote.tailscale.getIt")}</a>}
                <Switch checked={on} aria-label={t("devices.computers.title")} disabled={c.busy || c.accountBusy || (Boolean(blocked) && !on)} title={blocked ?? undefined}
                  onClick={() => void c.act((companion) => companion.setTailscaleComputers?.(!on) ?? companion.state())} />
              </span>
            </SettingRow>
          </SettingsRows>
        </SettingsGroup>
      )}
      {effectiveAddress && <ServerPairingCard simple={simple} reveal={false} forComputer address={effectiveAddress} />}
    </>
  );
}

const EMPTY_REMOTE_COMPANION_STATE: CompanionState = {
  enabled: false,
  keepAwake: false,
  port: 0,
  devices: [],
  pairing: null,
};

/** The same row wherever it is shown outside its Settings page: its own link to the app, the organization's policy and Tailscale's state. */
export function OtherComputersSetting({ simple = true }: { simple?: boolean }) {
  const { email, policy } = useStoreSelector((s) => ({
    email: s.config?.profile?.email,
    policy: s.config?.managedPolicy,
  }), sameFields);
  const c = usePhoneSetupController(email);
  if (!c.state && Boolean(companionBridge())) return null;
  const state = c.state ?? EMPTY_REMOTE_COMPANION_STATE;
  const blocked = policy?.remoteAccess === false ? t("policy.managedBy", { organization: policy.organizationName }) : null;
  return <TailnetComputers c={c} state={state} blocked={blocked} simple={simple} status={deriveTailscalePairingStatus(state)} canManageTailscale={Boolean(c.state)} />;
}
