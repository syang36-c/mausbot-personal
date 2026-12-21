import { useCallback, useEffect, useRef, useState } from "react";
import { useStoreActions } from "@/state/store-select";
import { ArrowUp, Check, Copy, LoaderCircle } from "lucide-react";
import { claudeSignInLink, useClaudeSignInWay } from "@/components/ClaudeSignIn";
import { chatgptPlanLink, deviceSignInProvider, type DeviceSignInStatus } from "@/components/DeviceSignIn";
import { engineReady } from "@/components/EngineLibrary";
import { needsSignIn } from "@/components/EngineSetup";
import { openExternalLink } from "@/lib/app-links";
import type { ConnectAiPlace } from "@/lib/analytics-allowlist";
import { connectAiStep, useConnectAiPlace, useConnectAiSteps } from "@/lib/connect-ai-events";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { plainSignIn } from "@/lib/onboarding";
import { claudeSignInOffered, watchTerminalSignIn, claudeWayFor, type ClaudeSignInWay } from "@/lib/claude-sign-in";
import { engineSignedIn } from "@/lib/product-events";
import { api, ApiError, type InstanceInfo } from "@/state/store";
import { freeFallback } from "../../../shared/ai-ranking";
import { deviceSignInLink, isDeviceSignInCode } from "../../../shared/device-sign-in";

const POLL_MS = 2_000;
const POLL_MAX_MS = 30_000;
const POLL_STALLS = 3;
const POLL_TIMEOUT_MS = 10_000;
export const PILL = "ui-button ui-button-pill ui-button-lg ui-button-primary w-[288px] max-w-full";
const QUIET_PILL = "ui-button ui-button-pill ui-button-lg w-[288px] max-w-full";

type Slot =
  | { kind: "start" }
  | { kind: "busy" }
  | { kind: "terminal" }
  | { kind: "waiting"; flowId: string; link: string | null }
  | { kind: "paste"; flowId: string; link: string | null }
  | { kind: "code"; flowId: string; code: string; link: string | null };

/** How the first screen's pill connects `instance`: in place for a website sign-in or an install the app does itself,
 * else through the Connect an AI dialog. */
export function pillWay(instance: InstanceInfo | undefined, way: ClaudeSignInWay = "in-app"): "install" | "sign-in" | "dialog" {
  if (instance && needsSignIn(instance) && claudeTerminal(instance, way)) return "sign-in";
  if (!instance || !plainSignIn(instance)) return "dialog";
  if (!needsSignIn(instance)) return "install";
  // A sign-in that may need its redirect pasted back has no room in the pill.
  return instance.authentication?.method === "callback-url" ? "dialog" : "sign-in";
}

function claudeTerminal(instance: InstanceInfo | undefined, way: ClaudeSignInWay): boolean {
  return Boolean(instance && claudeSignInOffered(instance, way) && claudeWayFor(instance, way) === "terminal");
}

/** One AI connected from the first screen's pill: installed (when the app installs it), signed in on the provider's
 * page, and the code pasted or shown in the same place. A finished sign-in refreshes the AIs, where the welcome's test
 * message takes over. `place` names the first-run flow for usage analytics. */
export function useSignInPill(instance: InstanceInfo | undefined, place: ConnectAiPlace | null = null) {
  const { refreshInstances, refreshModels } = useStoreActions();
  const way = useClaudeSignInWay();
  const terminal = claudeTerminal(instance, way);
  const signedIn = instance?.snapshot.authenticated === true;
  const [slot, setSlot] = useState<Slot>({ kind: "start" });
  const [error, setError] = useState<string | null>(null);
  const id = instance?.instanceId ?? "";
  const method = instance?.authentication?.method;
  const provider = deviceSignInProvider(instance?.driverKind ?? "");
  const base = `/api/instances/${encodeURIComponent(id)}`;
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const done = useCallback(async (counted = true) => {
    if (counted) engineSignedIn(method === "paste-code" ? "claude" : provider,
      method === "browser-pkce" ? "browser" : method === "paste-code" ? "code" : "device_code");
    try { await refreshInstances(); } catch {}
    try { await refreshModels(id); } catch {}
    if (live.current) setSlot({ kind: "start" });
  }, [id, provider, method, refreshInstances, refreshModels]);

  const fail = (cause: unknown) => {
    if (!live.current) return;
    setError(cause instanceof Error ? cause.message : t("engineSetup.device.failed"));
    setSlot({ kind: "start" });
  };

  const [installed, setInstalled] = useState(false);
  const install = async () => {
    setSlot({ kind: "busy" });
    setError(null);
    try {
      await api(`${base}/install`, { method: "POST" });
      try { await refreshInstances(); } catch {}
      try { await refreshModels(id); } catch {}
      if (live.current) { setSlot({ kind: "start" }); setInstalled(true); }
    } catch (cause) { fail(cause); }
  };

  const reopen = async (link: string) => {
    setError(null);
    try { await openExternalLink(link); }
    catch { setError(t("onboarding.meet.openError")); }
  };
  const cancel = async () => {
    if (!("flowId" in slot)) return;
    setSlot({ kind: "busy" });
    setError(null);
    try {
      await api(`${base}/auth/cancel`, { method: "POST", body: JSON.stringify({ flowId: slot.flowId }) });
      setSlot({ kind: "start" });
    } catch (cause) { fail(cause); }
  };
  const start = async () => {
    setSlot({ kind: "busy" });
    setError(null);
    if (place) connectAiStep("sign_in_started", place, { driverKind: instance?.driverKind ?? "" });
    try {
      if (terminal) {
        await api(`${base}/auth/terminal`, { method: "POST", body: JSON.stringify({}) });
        return setSlot({ kind: "terminal" });
      }
      const { auth }: { auth: DeviceSignInStatus } = await api(`${base}/auth/start`, { method: "POST" });
      if (auth.phase === "succeeded") return void await done();
      if (auth.phase !== "waiting" || !auth.flowId) throw new Error(auth.message ?? t("engineSetup.device.failed"));
      const flowId = auth.flowId;
      const link = method === "paste-code" ? claudeSignInLink(auth.authorizationUrl)
        : method === "browser-pkce" ? chatgptPlanLink(auth.authorizationUrl)
        : deviceSignInLink(provider, auth.authorizationUrl, auth.userCode);
      const code = isDeviceSignInCode(provider, auth.userCode) ? auth.userCode : null;
      setSlot(method === "paste-code" ? { kind: "paste", flowId, link }
        : code ? { kind: "code", flowId, code, link } : { kind: "waiting", flowId, link });
      if (link) void reopen(link);
    } catch (cause) { fail(cause); }
  };

  const startNow = useRef(start);
  startNow.current = start;
  useEffect(() => {
    if (!installed) return;
    setInstalled(false);
    if (instance && pillWay(instance, way) === "sign-in") void startNow.current();
  }, [installed, instance, way]);

  const submit = async (code: string) => {
    if (slot.kind !== "paste" || !code.trim()) return;
    const flowId = slot.flowId;
    setSlot({ kind: "busy" });
    setError(null);
    try {
      await api(`${base}/auth/complete`, { method: "POST", body: JSON.stringify({ flowId, code: code.trim() }) });
      await done();
    } catch (cause) {
      fail(cause);
    }
  };

  const inTerminal = slot.kind === "terminal";
  useEffect(() => {
    if (!inTerminal) return;
    if (signedIn) return void done(false);
    return watchTerminalSignIn(id, api, () => refreshInstances(), () => setSlot({ kind: "start" }));
  }, [inTerminal, signedIn, done, refreshInstances, id]);

  const polling = slot.kind === "waiting" || slot.kind === "code" ? slot.flowId : null;
  useEffect(() => {
    if (!polling) return;
    const controller = new AbortController();
    let timer: number | undefined;
    let stalls = 0;
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      timer = window.setTimeout(check, Math.min(POLL_MS * 2 ** stalls, POLL_MAX_MS));
    };
    const check = () => {
      void api(`${base}/auth/status?flowId=${encodeURIComponent(polling)}`, { signal: controller.signal, timeoutMs: POLL_TIMEOUT_MS })
        .then(({ auth }: { auth: DeviceSignInStatus }) => {
          if (cancelled) return;
          if (auth.phase === "succeeded") return void done();
          if (auth.phase !== "waiting") return fail(new Error(auth.message ?? t("engineSetup.device.failed")));
          stalls = 0;
          if (isDeviceSignInCode(provider, auth.userCode)) {
            const code = auth.userCode;
            setSlot((current) => current.kind === "code" && current.flowId === polling && current.code !== code
              ? { ...current, code, link: deviceSignInLink(provider, auth.authorizationUrl, code) } : current);
          }
          schedule();
        })
        .catch((cause) => {
          if (cancelled || controller.signal.aborted) return;
          // The server named a real problem (a flow that is gone, a dead session): show its words at once. A
          // request that never came back or a dropped connection only counts as a miss and slows the poll down.
          if (cause instanceof ApiError && cause.status < 500) return fail(cause);
          stalls += 1;
          if (stalls >= POLL_STALLS) fail(new Error(t("engineSetup.device.unreachable")));
          else schedule();
        });
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      controller.abort();
    };
  }, [polling, base, done, provider]);

  return { slot, error, install, start, submit, way, reopen, cancel };
}

type PillState = ReturnType<typeof useSignInPill>;

function CodeSlot({ code }: { code: string }) {
  const { state, copy } = useCopyFeedback(code);
  return (
    <div data-sign-in="code" className="flex h-9 w-[288px] max-w-full items-center justify-between rounded-[18px] border-[0.5px] border-ink/10 bg-composer pl-4 pr-1">
      <span className="font-mono text-[15px] tracking-[0.08em] text-ink">{code}</span>
      <button type="button" onClick={copy} aria-label={t("engineSetup.copy")} title={t("engineSetup.copy")}
        className="flex size-7 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/[0.06] hover:text-ink">
        {state === "copied" ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  );
}

function PasteSlot({ name, onSubmit }: { name: string; onSubmit: (code: string) => void }) {
  const [code, setCode] = useState("");
  return (
    <form data-sign-in="paste" className="relative w-[288px] max-w-full" onSubmit={(event) => { event.preventDefault(); onSubmit(code); }}>
      <input autoFocus value={code} onChange={(event) => setCode(event.target.value)} aria-label={t("onboarding.meet.paste", { name })}
        placeholder={t("onboarding.meet.paste", { name })}
        className="h-9 w-full rounded-[18px] border-[0.5px] border-ink/10 bg-composer pl-4 pr-10 text-[14px] leading-5 text-ink placeholder:text-ink-tertiary" />
      <button type="submit" disabled={!code.trim()} aria-label={t("onboarding.meet.pasteSubmit")} title={t("onboarding.meet.pasteSubmit")}
        className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-ink text-app disabled:opacity-40">
        <ArrowUp size={14} strokeWidth={2} />
      </button>
    </form>
  );
}

/** The first screen's 288×36 slot while an AI is still to connect: its one button, the field for the code a provider
 * shows, or the code to enter on the provider's page. A `quiet` pill is one of the choices under the first, and one
 * that already works (OpenCode's free backup) is used as it is once picked. */
export function SignInPill({ pill, instance, name = instance?.displayName ?? "", quiet = false, setUp = false, waiting, retryFree, onDialog, onPick }: {
  pill: PillState;
  instance: InstanceInfo | undefined;
  name?: string;
  quiet?: boolean;
  /** Its command-line app isn't here yet: the pill says Set up, not Install or Connect. */
  setUp?: boolean;
  /** The test message after a sign-in is under way: the pill waits with it. */
  waiting: boolean;
  retryFree?: boolean;
  onDialog: (button: HTMLButtonElement) => void;
  /** The person picked this AI. */
  onPick?: () => void;
}) {
  const { slot, install, start, submit, way } = pill;
  const step = useConnectAiSteps(useConnectAiPlace());
  const look = quiet ? QUIET_PILL : PILL;
  if ("flowId" in slot && !waiting) {
    const link = slot.link;
    return <div className="flex w-[288px] max-w-full flex-col items-center">
      {slot.kind === "paste" ? <PasteSlot name={name} onSubmit={(code) => void submit(code)} />
        : slot.kind === "code" ? <CodeSlot code={slot.code} />
        : <div data-sign-in="waiting" role="status" className="flex min-h-9 items-center gap-2 text-[14px]">
          <LoaderCircle size={14} aria-hidden="true" className="animate-spin" />{t("onboarding.meet.waiting", { name })}
        </div>}
      <div className="mt-1 flex flex-wrap justify-center gap-x-4 text-[13px]">
        {link && <button type="button" className="min-h-7 text-accent-text hover:underline" onClick={() => void pill.reopen(link)}>{t("onboarding.meet.reopen")}</button>}
        <button type="button" className="min-h-7 text-ink-secondary hover:underline" onClick={() => void pill.cancel()}>{t("onboarding.meet.cancelSignIn")}</button>
      </div>
    </div>;
  }
  if (waiting || slot.kind === "busy" || slot.kind === "terminal") {
    const reopen = slot.kind === "terminal" && !waiting;
    return (
      <button type="button" data-sign-in="waiting" className={look} aria-disabled={!reopen}
        title={reopen ? t("claudeSignIn.terminal.start") : undefined}
        onClick={() => { if (reopen) void start(); }}>
        <LoaderCircle size={14} aria-hidden="true" className="shrink-0 animate-spin" />
        {reopen ? t("claudeSignIn.terminal.waiting") : t("onboarding.meet.waiting", { name })}
      </button>
    );
  }
  const action = instance && engineReady(instance) ? "use" : pillWay(instance, way);
  const label = action === "use" && retryFree ? `${name} · ${t("common.checkAgain")}`
    : action === "use" && freeFallback(instance!) ? t("onboarding.meet.startFree", { name })
    : setUp && (action === "install" || action === "dialog") ? t("onboarding.meet.setUp", { name })
    : action === "install" ? t("onboarding.meet.install", { name })
    : action === "sign-in" ? t("onboarding.meet.signIn", { name })
    : instance ? t("onboarding.meet.connectNamed", { name }) : t("onboarding.meet.connectAi");
  return (
    <button type="button" data-primary={quiet ? undefined : ""} data-sign-in={action} className={look}
      onClick={(event) => {
        step("chosen", { driverKind: instance?.driverKind ?? "" });
        onPick?.();
        if (action === "install") void install();
        else if (action === "sign-in") void start();
        else if (action === "dialog") onDialog(event.currentTarget);
      }}>
      {label}
    </button>
  );
}
