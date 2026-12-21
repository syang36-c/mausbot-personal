import { useEffect, useState } from "react";
import { Loader2, Pencil, RotateCw, Trash2 } from "lucide-react";
import { ConfirmDialog } from "./ConfirmDialog";
import { api, ApiError, type InstanceInfo } from "@/state/store";
import { useStoreActions, useStoreSelector } from "@/state/store-select";
import { t } from "@/lib/i18n";
import { keySaved } from "@/lib/product-events";
import { addedServers } from "@/lib/openai-compat-endpoints";
import { cn } from "@/lib/cn";
import { useAdvancedMode } from "@/lib/interface-mode";
import { KEY_FIELD } from "./keys/KeyRow";
import { OpenAiCompatCustomHeaders } from "./OpenAiCompatCustomHeaders";
import { Select } from "./Select";
import { useAddServer } from "./GlmServer";

export function modelIds(text: string): string[] {
  return [...new Set(text.split(/[,，、\s]+/).map((id) => id.trim()).filter(Boolean))];
}

const INPUT = cn(KEY_FIELD, "font-sans");
/** A slow computer can take minutes before a local model's first words, so the wait is the person's call. */
export const REPLY_WAIT_CHOICES = [5, 10, 20, 30, 60] as const;
const EDIT_LABEL = "flex flex-col gap-1 text-[12px] leading-4 text-ink-secondary";
const ICON_BUTTON = "ui-icon-button shrink-0 hover:text-ink";
/** Google's Gemini API speaks the OpenAI protocol here; the key comes from Google AI Studio. */
export const GEMINI_PRESET = { name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai" } as const;
const GEMINI_KEY_URL = "https://aistudio.google.com/api-keys";

/** The server accepts at most this many model IDs per server, each up to this many characters. */
const MODEL_ID_LIMITS = { count: 64, length: 200 } as const;
const withinModelIdLimits = (ids: string[]) => ids.length <= MODEL_ID_LIMITS.count && ids.every((id) => id.length <= MODEL_ID_LIMITS.length);

const saveSettings = (instanceId: string, settings: { replyWaitMinutes?: number | null; models?: string[]; url?: string; apiKey?: string }): Promise<{ instances?: unknown; warning?: unknown }> =>
  api(`/api/instances/${encodeURIComponent(instanceId)}`, { method: "PATCH", body: JSON.stringify(settings) });

/** The server keeps a saved key only for the origin (scheme, host and port) it was entered for
 * (server/openai-compat-endpoints.ts), so https to http counts as a change. */
export function originChanged(saved: string | undefined, next: string): boolean {
  try { return !saved || new URL(next.trim()).origin !== new URL(saved).origin; } catch { return false; }
}

function ReplyWaitSelect({ server, disabled, onPick }: { server: InstanceInfo; disabled: boolean; onPick: (minutes: number | null) => void }) {
  return (
    <Select
      size="sm"
      className="shrink-0"
      value={server.replyWaitMinutes ?? ""}
      onChange={(event) => onPick(event.target.value ? Number(event.target.value) : null)}
      disabled={disabled}
      aria-label={t("apiInstances.replyWaitFor", { name: server.displayName })}
      title={t("apiInstances.replyWaitHint")}
    >
      <option value="">{t("apiInstances.replyWaitDefault")}</option>
      {[...new Set([...REPLY_WAIT_CHOICES, ...(server.replyWaitMinutes ? [server.replyWaitMinutes] : [])])].sort((a, b) => a - b).map((minutes) => (
        <option key={minutes} value={minutes}>{t("apiInstances.replyWaitMinutes", { minutes: String(minutes) })}</option>
      ))}
    </Select>
  );
}

/** The built-in server whose base URL is set above, often a local Ollama: the same wait as an added server. */
export function BuiltInReplyWait() {
  const { busy, error, run } = useServerAction();
  const server = useStoreSelector((state) => state.instances.find((instance) => instance.instanceId === "openaiCompat" && instance.driverKind === "openai-compat"));
  const hasUrl = useStoreSelector((state) => Boolean(state.config?.openaiCompat?.url));
  if (!server || !hasUrl) return null;
  return (
    <div className="flex flex-col gap-1">
      <ReplyWaitSelect server={server} disabled={!!busy} onPick={(minutes) => void run("wait", () => saveSettings(server.instanceId, { replyWaitMinutes: minutes }))} />
      <p className="text-[12px] leading-4 text-ink-secondary">{t("apiInstances.replyWaitHint")}</p>
      {error && <div role="alert" className="text-[12px] leading-4 text-danger">{error}</div>}
    </div>
  );
}

export function OtherOpenAiCompatServers() {
  const instances = useStoreSelector((state) => state.instances);
  return <AddedServers servers={addedServers(instances)} />;
}

type Server = ReturnType<typeof addedServers>[number];

function origin(url: string) {
  try { return new URL(url).origin; } catch { return null; }
}

function endpointErrors(url: string, models: string[]) {
  let valid = false;
  try {
    const parsed = new URL(url);
    valid = url.trim().length <= 512 && ["http:", "https:"].includes(parsed.protocol)
      && !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
  } catch {}
  return {
    url: valid ? null : t("apiInstances.invalidUrl"),
    models: withinModelIdLimits(models) ? null : t("apiInstances.modelsLimit", MODEL_ID_LIMITS),
  };
}

function fieldError(id: string, error: string | null) {
  return error && <span id={id} role="alert" className="text-danger">{error}</span>;
}

function useServerAction() {
  const { dispatch, refreshInstances } = useStoreActions();
  const [busy, setBusy] = useState<"add" | "save" | "refresh" | "wait" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (kind: NonNullable<typeof busy>, request: () => Promise<{ instances?: unknown; warning?: unknown }>, onDone?: (warning: boolean) => void) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      const { instances, warning } = await request();
      if (Array.isArray(instances)) dispatch({ type: "instances", instances });
      else await refreshInstances({ reportErrors: true });
      onDone?.(Boolean(warning));
    } catch (cause) {
      if (cause instanceof ApiError && cause.body?.error === "provider settings are already being updated") setError(t("apiInstances.providerBusy"));
      else if (kind === "remove" && cause instanceof ApiError && cause.status === 409) setError(t("apiInstances.inUse"));
      else setError(cause instanceof Error && cause.message || t("apiInstances.failed"));
    } finally { setBusy(null); }
  };
  return { busy, error, run };
}

function RemoveButton({ server, action, icon }: { server: Server; action: ReturnType<typeof useServerAction>; icon?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const count = useStoreSelector((s) => s.bots.filter((bot) => bot.modelSelection.instanceId === server.instanceId
    || bot.fallback?.some((entry) => entry.instanceId === server.instanceId)
    || bot.tasks?.some((task) => task.modelSelection?.instanceId === server.instanceId)).length);
  const name = server.displayName;
  const label = t("apiInstances.remove", { name });
  const host = server.url && URL.canParse(server.url) ? new URL(server.url).host : name;
  return <>
    <button type="button" disabled={!!action.busy || count > 0} aria-label={icon ? label : undefined} title={label}
      className={icon ? `${ICON_BUTTON} hover:bg-danger/10 hover:text-danger` : "rounded-lg px-2 py-1.5 text-[12px] font-medium text-danger hover:bg-danger/10 disabled:opacity-50"}
      onClick={() => setConfirming(true)}>
      {action.busy === "remove" ? <Loader2 size={14} className="animate-spin" /> : icon ? <Trash2 size={13} aria-hidden="true" /> : t("accounts.remove")}
    </button>
    {count > 0 && <p className="basis-full text-[12px] text-ink-secondary">{t("accounts.inUse", { count: String(count) })}</p>}
    <ConfirmDialog open={confirming} title={t("accounts.removeTitle", { name })} body={t("apiInstances.removeBody", { host })}
      confirmLabel={t("accounts.remove")} confirmDisabled={count > 0} onCancel={() => setConfirming(false)}
      onConfirm={() => {
        setConfirming(false);
        void action.run("remove", () => api(`/api/instances/${encodeURIComponent(server.instanceId)}`, { method: "DELETE" }));
      }} />
  </>;
}

export function RemoveServer({ server }: { server: Server }) {
  const action = useServerAction();
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    <RemoveButton server={server} action={action} />
    {action.error && <p role="alert" className="text-[12px] text-danger">{action.error}</p>}
  </div>;
}

function ServerRow({ server, advanced }: { server: Server; advanced: boolean }) {
  const action = useServerAction();
  const { busy, run, error } = action;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [unreadable, setUnreadable] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!refreshed) return;
    const timer = setTimeout(() => setRefreshed(false), 3000);
    return () => clearTimeout(timer);
  }, [refreshed]);
  const id = server.instanceId;
  const newUrl = url.trim().replace(/\/+$/, "");
  const urlChanged = newUrl !== (server.url ?? "");
  const needsKey = urlChanged && !key.trim() && !server.placeholderKey && originChanged(server.url, newUrl);
  const ids = modelIds(text);
  const errors = endpointErrors(url, ids);
  const saving = !!busy;
  return <div className="py-1.5" data-server={id} aria-busy={saving}>
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 @max-[480px]/rows:basis-full">
        <div title={server.displayName} className="truncate text-[13px] leading-5 text-ink">{server.displayName}</div>
        {server.url && <div title={server.url} className="truncate text-[12px] leading-4 text-ink-secondary">{server.url}</div>}
      </div>
      <ReplyWaitSelect server={server} disabled={saving} onPick={(minutes) => {
        setRefreshed(false);
        void run("wait", () => saveSettings(id, { replyWaitMinutes: minutes }));
      }} />
      {busy === "wait" && <Loader2 size={14} className="animate-spin" />}
      <button type="button" onClick={() => {
        setText((server.managedModels ?? []).join(", "));
        setUrl(server.url ?? "");
        setKey("");
        setEditing(!editing);
        setChecked(false);
        setUnreadable(false);
      }} disabled={saving} aria-label={t("apiInstances.editServer", { name: server.displayName })} aria-expanded={editing}
        title={t("apiInstances.editServer", { name: server.displayName })} className={ICON_BUTTON}>
        <Pencil size={13} aria-hidden="true" />
      </button>
      <button type="button" onClick={() => {
        setRefreshed(false);
        void run("refresh", () => api(`/api/instances/${encodeURIComponent(id)}/refresh-models`, { method: "POST" }), () => setRefreshed(true));
      }} disabled={saving} aria-label={t("apiInstances.refreshModels", { name: server.displayName })}
        title={t("apiInstances.refreshModels", { name: server.displayName })} className={ICON_BUTTON}>
        {busy === "refresh" ? <Loader2 size={14} className="animate-spin" /> : <RotateCw size={13} aria-hidden="true" />}
      </button>
      <RemoveButton server={server} action={action} icon />
    </div>
    {editing && <div className="mt-1.5 flex flex-col gap-1.5">
      <label className={EDIT_LABEL}>{t("apiInstances.url")}
        <input name="url" type="url" value={url} onChange={(e) => { setUrl(e.target.value); if (key && origin(url) !== origin(e.target.value)) setKey(""); }}
          placeholder="https://api.example.com/v1" aria-label={t("apiInstances.urlFor", { name: server.displayName })} spellCheck={false}
          aria-invalid={checked && !!errors.url} aria-describedby={checked && errors.url ? id + "-url" : undefined} disabled={saving} className={INPUT} />
        {checked && fieldError(id + "-url", errors.url)}
      </label>
      <label className={EDIT_LABEL}>{t("apiInstances.key")}
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t("apiInstances.keepKey")}
          aria-label={t("apiInstances.keyFor", { name: server.displayName })} aria-describedby={needsKey ? id + "-key" : undefined} autoComplete="off" disabled={saving} className={INPUT} />
        {needsKey && <span id={id + "-key"}>{t("apiInstances.newHostKey")}</span>}
      </label>
      <label className={EDIT_LABEL}>{t("apiInstances.modelLabel")}
        <input name="models" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("apiInstances.models")}
          aria-label={t("apiInstances.modelsFor", { name: server.displayName })} spellCheck={false} disabled={saving} className={INPUT}
          aria-invalid={checked && !!errors.models} aria-describedby={checked && errors.models ? id + "-models" : undefined} />
        {checked && fieldError(id + "-models", errors.models)}
      </label>
      <p className="text-[12px] leading-4 text-ink-secondary">{t("apiInstances.editModelsHint")}</p>
      <div className="flex gap-1.5">
        <button type="button" disabled={saving || needsKey} className="ui-button" onClick={(e) => {
          setChecked(true);
          if (errors.url || errors.models) {
            e.currentTarget.closest("[data-server]")?.querySelector<HTMLInputElement>(errors.url ? '[name="url"]' : '[name="models"]')?.focus();
            return;
          }
          setRefreshed(false);
          setUnreadable(false);
          const settings = { models: ids, ...(urlChanged ? { url: newUrl } : {}), ...(key.trim() ? { apiKey: key.trim() } : {}) };
          void run("save", () => saveSettings(id, settings), (warned) => {
            setKey("");
            setUnreadable(warned);
            setEditing(warned);
          });
        }}>{busy === "save" && <Loader2 size={14} className="animate-spin" />}{t("common.save")}</button>
        <button type="button" onClick={() => { setEditing(false); setKey(""); }} disabled={saving} className="ui-button">{t("common.cancel")}</button>
      </div>
      {unreadable && <p role="status" className="text-[12px] leading-4 text-ink-secondary">{t("apiInstances.modelsUnreadable")}</p>}
      {advanced && <OpenAiCompatCustomHeaders server={server} disabled={saving} />}
    </div>}
    {error && <div role="alert" className="text-[12px] leading-4 text-danger">{error}</div>}
    {refreshed && !error && !busy && <p role="status" className="text-[12px] text-success">{t("apiInstances.refreshed")}</p>}
  </div>;
}

function AddedServers({ servers }: { servers: Server[] }) {
  const { busy, error, run } = useServerAction();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [keyOrigin, setKeyOrigin] = useState<string | null>(null);
  const [models, setModels] = useState("");
  const [local, setLocal] = useState(false);
  const [checked, setChecked] = useState(false);
  const advanced = useAdvancedMode();
  const ids = modelIds(models);
  const errors = { name: name.trim().length > 80 ? t("apiInstances.nameLimit") : null, ...endpointErrors(url, ids) };
  const changed = !!key && origin(url) !== keyOrigin;
  const ready = Boolean(name.trim() && url.trim() && key.trim() && !changed);
  const add = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!ready) return;
    setChecked(true);
    const first = Object.entries(errors).find(([, error]) => error);
    if (first) {
      event.currentTarget.parentElement?.querySelector<HTMLInputElement>(`[name="${first[0]}"]`)?.focus();
      return;
    }
    void run("add", () => api("/api/instances/openai-compat", {
      method: "POST",
      body: JSON.stringify({ displayName: name.trim(), url: url.trim(), key: key.trim(), ...(ids.length ? { models: ids } : {}), ...(advanced && local ? { local: true } : {}) }),
    }).then(
      (added) => { keySaved("custom_endpoint", "settings", "unverified"); return added; },
      (cause: unknown) => { keySaved("custom_endpoint", "settings", "error"); throw cause; },
    ), () => { setName(""); setUrl(""); setKey(""); setModels(""); setLocal(false); setChecked(false); });
  };

  return (
    <div data-api-keys-other>
      <div className="mb-0.5 text-[13px] font-medium leading-[18px] text-ink">{t("apiInstances.title")}</div>
      <p className="mb-2 text-[12px] leading-4 text-ink-secondary">{t("apiInstances.subtitle")}</p>
      <p className="mb-2 text-[12px] leading-4 text-ink-secondary">{t("apiInstances.noShellHint")}</p>
      {servers.length === 0 && <p className="text-[12px] leading-4 text-ink-secondary">{t("apiInstances.empty")}</p>}
      {servers.map((server) => <ServerRow key={server.instanceId} server={server} advanced={advanced} />)}
      <div className="mt-2 flex flex-col gap-1.5">
        <button type="button" onClick={(event) => {
          if (origin(url) !== origin(GEMINI_PRESET.url) || changed) { setKey(""); setModels(""); setLocal(false); }
          setName(GEMINI_PRESET.name);
          setUrl(GEMINI_PRESET.url);
          setChecked(false);
          event?.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type="password"]')?.focus();
        }} disabled={!!busy} className="ui-button self-end">{t("apiInstances.geminiPreset")}</button>
        {url.trim() === GEMINI_PRESET.url && <p className="text-[12px] leading-4 text-ink-secondary">{t("apiInstances.geminiKeyHint")}</p>}
        <label className={EDIT_LABEL}>{t("apiInstances.name")}
          <input name="name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("apiInstances.name")} aria-label={t("apiInstances.name")}
            aria-invalid={checked && !!errors.name} aria-describedby={checked && errors.name ? "add-server-name" : undefined} spellCheck={false} disabled={!!busy} className={INPUT} />
          {checked && fieldError("add-server-name", errors.name)}
        </label>
        <label className={EDIT_LABEL}>{t("apiInstances.url")}
          <input name="url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.example.com/v1" aria-label={t("apiInstances.url")}
            aria-invalid={checked && !!errors.url} aria-describedby={checked && errors.url ? "add-server-url" : undefined} spellCheck={false} disabled={!!busy} className={INPUT} />
          {checked && fieldError("add-server-url", errors.url)}
        </label>
        <label className={EDIT_LABEL}>{t("apiInstances.key")}
          <input type="password" value={changed ? "" : key} onChange={(e) => { setKey(e.target.value); setKeyOrigin(origin(url)); }} placeholder={t("apiInstances.key")} aria-label={t("apiInstances.key")}
            aria-invalid={changed} aria-describedby={changed ? "add-server-key" : undefined} autoComplete="off" disabled={!!busy} className={INPUT} />
          {changed && fieldError("add-server-key", t("apiInstances.changedOrigin"))}
        </label>
        <label className={EDIT_LABEL}>{t("apiInstances.modelLabel")}
          <input name="models" value={models} onChange={(e) => setModels(e.target.value)} placeholder={t("apiInstances.models")} aria-label={t("apiInstances.models")}
            aria-invalid={checked && !!errors.models} aria-describedby={checked && errors.models ? "add-server-models" : undefined} spellCheck={false} disabled={!!busy} className={INPUT} />
          {checked && fieldError("add-server-models", errors.models)}
        </label>
        <p className="text-[12px] leading-4 text-ink-secondary">{t("apiInstances.modelsHint")}</p>
        {advanced && <label className="flex items-start gap-2 text-[13px]">
          <input className="mt-1 accent-accent" type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} disabled={busy !== null} />
          <span className="text-ink">
            {t("apiInstances.localModel")}
            <span className="mt-0.5 block text-[12px] leading-4 text-ink-secondary">{t("apiInstances.localModelHint")}</span>
          </span>
        </label>}
        <button
          type="button"
          onClick={add}
          disabled={busy !== null || !ready}
          className="ui-button self-end"
        >
          {busy === "add" ? t("apiInstances.adding") : t("apiInstances.add")}
        </button>
      </div>
      {error && <div role="alert" className="mt-1 text-[12px] text-danger">{error}</div>}
    </div>
  );
}

export const LM_STUDIO_PLACEHOLDER_KEY = "lm-studio";

export function lmStudioBaseUrl(port: string): string | null {
  const text = port.trim();
  if (!/^[1-9]\d{0,4}$/.test(text)) return null;
  const value = Number(text);
  if (value > 65535) return null;
  return `http://127.0.0.1:${value}/v1`;
}

export function LmStudioServer({ heading = true }: { heading?: boolean } = {}) {
  const instances = useStoreSelector((state) => state.instances);
  const added = addedServers(instances);
  const [port, setPort] = useState("1234");
  const [token, setToken] = useState("");
  const { busy, error, add: addServer } = useAddServer();
  const url = lmStudioBaseUrl(port);
  const present = Boolean(url && added.some((server) => server.url === url));

  const add = () => {
    if (busy || !url || present) return;
    void addServer({ displayName: "LM Studio", url, key: token.trim() || LM_STUDIO_PLACEHOLDER_KEY, catalog: "lmstudio" })
      .then((added) => { if (added) setToken(""); });
  };

  return (
    <div>
      {heading && <div className="text-[13px] text-ink">{t("lmStudio.title")}</div>}
      <p className={cn("text-[12px] leading-4 text-ink-secondary", heading && "mt-1")}>{t("lmStudio.desc")}</p>
      <div className="mt-2 flex flex-col gap-1.5">
        <label className="flex flex-col gap-1.5 text-[13px] font-medium leading-[18px] text-ink">
          {t("lmStudio.port")}
          <input
            inputMode="numeric"
            value={port}
            onChange={(event) => setPort(event.target.value)}
            aria-label={t("lmStudio.port")}
            spellCheck={false}
            disabled={busy}
            className={INPUT}
          />
        </label>
        <input
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder={t("lmStudio.token")}
          aria-label={t("lmStudio.token")}
          autoComplete="off"
          disabled={busy}
          className={INPUT}
        />
        <p className="text-[12px] leading-4 text-ink-secondary">{t("lmStudio.tokenHint")}</p>
        {url && <p className="truncate text-[12px] leading-4 text-ink-secondary">{url}</p>}
        <button
          type="button"
          onClick={add}
          disabled={busy || !url || present}
          className="ui-button self-end"
        >
          {busy ? t("lmStudio.adding") : t("lmStudio.add")}
        </button>
        {present && <p className="text-[12px] text-ink-secondary">{t("lmStudio.added")}</p>}
      </div>
      {error && <div className="mt-1 text-[12px] text-danger">{error}</div>}
    </div>
  );
}

/** True once a server at Google's Gemini address (any path, as the server checks it) is added, so the Providers list stops offering Google AI Studio. */
export function hasGeminiServer(instances: readonly InstanceInfo[]): boolean {
  const origin = new URL(GEMINI_PRESET.url).origin;
  return addedServers(instances).some((server) => {
    try {
      return server.url !== undefined && new URL(server.url).origin === origin;
    } catch {
      return false;
    }
  });
}

/** Google AI Studio in the Providers list: a Gemini API key, added as an OpenAI-compatible server at Google's address. */
export function GeminiServer() {
  const [key, setKey] = useState("");
  const { busy, error, add: addServer } = useAddServer();
  const add = () => {
    if (busy || !key.trim()) return;
    void addServer({ displayName: GEMINI_PRESET.name, url: GEMINI_PRESET.url, key: key.trim() })
      .then((added) => { if (added) setKey(""); });
  };

  return (
    <div data-gemini-server="">
      <p className="text-[12px] leading-4 text-ink-secondary">{t("geminiServer.desc")}</p>
      <a href={GEMINI_KEY_URL} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-[12px] leading-4 text-accent-text hover:underline">{t("geminiServer.getKey")}</a>
      <div className="mt-2 flex flex-col gap-1.5">
        <input type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder={t("geminiServer.key")} aria-label={t("geminiServer.key")}
          autoComplete="off" disabled={busy} className={INPUT} />
        <button type="button" onClick={add} disabled={busy || !key.trim()} className="ui-button self-end">
          {busy ? t("apiInstances.adding") : t("geminiServer.add")}
        </button>
      </div>
      {error && <div className="mt-1 text-[12px] text-danger">{error}</div>}
    </div>
  );
}
