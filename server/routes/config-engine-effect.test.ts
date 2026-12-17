import { avatarImageStatus } from "../avatar-image.ts";
import { imageSlots } from "../image-generation.ts";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppSettings } from "../app-settings/host.ts";
import { Store } from "../store.ts";
import { createSettingsRegistry, type RegistryDeps } from "../app-settings/registry.ts";
import { CONFIG_PATCH_FIELDS, ownerLendingEnabled, parseConfigPatch, DATA_DIR, instanceConfigs, loadConfig, saveConfig } from "../config.ts";
import { describeDecider } from "../decider/index.ts";
import { OpenAICompatDriver } from "../drivers/openai-compat.ts";
import type { RequestAuth } from "../request-auth.ts";
import { patchMayChangeEngineStatus } from "./config-engine-effect.ts";
import { createConfigRoutes, type ConfigRouteDeps } from "./config.ts";

describe("which config patches can change an engine's status", () => {
  it("is none of what the app shows, or the names and text that go into prompts", () => {
    for (const patch of [
      { onboarding: { hintsSeen: ["welcome"], reelSeen: true, completedAt: "2026-11-20", version: 3, firstTurnAt: "2026-11-20" } },
      { profile: { name: "Ada", email: "ada@example.test", aboutMe: "I write compilers", avatarUrl: "" } },
      { language: "de" },
      { computerName: "Desk" },
      { everyBotRules: "Be brief." },
      { language: "de", onboarding: { reelSeen: true }, tts: undefined },
      {},
    ]) expect(patchMayChangeEngineStatus(patch), JSON.stringify(patch)).toBe(false);
  });

  it("is every other field a patch can carry, whatever it holds", () => {
    const quiet = new Set(["language", "computerName", "everyBotRules", "onboarding", "profile"]);
    const others = Object.keys(CONFIG_PATCH_FIELDS).filter((field) => !quiet.has(field));
    expect(others).toEqual(expect.arrayContaining(["anthropic", "openai", "openaiCompat", "xai", "opencodeGo", "composio", "box", "vps", "tts", "decider", "imageGen", "live", "signIn",
      "defaultModelSelection", "automaticRecovery", "localVm", "browserEngine", "browserProfiles", "threads", "context", "mcp"]));
    for (const field of others) {
      expect(patchMayChangeEngineStatus({ [field]: {} }), field).toBe(true);
      expect(patchMayChangeEngineStatus({ onboarding: { reelSeen: true }, [field]: "" }), `${field} beside a quiet field`).toBe(true);
    }
  });

  it("is a field or a flag nobody has listed yet", () => {
    expect(patchMayChangeEngineStatus({ somethingNew: true })).toBe(true);
    expect(patchMayChangeEngineStatus({ instances: {} })).toBe(true);
    expect(patchMayChangeEngineStatus({ features: { somethingNew: true } })).toBe(true);
    expect(patchMayChangeEngineStatus({ onboarding: { somethingNew: 1 } })).toBe(true);
    expect(patchMayChangeEngineStatus({ profile: { name: "Ada", shell: "/bin/zsh" } })).toBe(true);
    expect(patchMayChangeEngineStatus({ toString: 1 })).toBe(true);
  });

  it("is every engine-facing feature flag", () => {
    for (const flag of ["browser", "claudeUserMcp", "claudeUserSkills", "acpPlanLines", "skillsLibrary", "sharedComputers"]) {
      expect(patchMayChangeEngineStatus({ features: { [flag]: true } }), flag).toBe(true);
    }
  });

  it("is a quiet field holding something other than its own shape", () => {
    expect(patchMayChangeEngineStatus({ onboarding: null })).toBe(true);
    expect(patchMayChangeEngineStatus({ onboarding: ["reelSeen"] })).toBe(true);
    expect(patchMayChangeEngineStatus({ profile: "Ada" })).toBe(true);
  });
});

describe("saving config and the engines' status", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
    for (const key of ["OMB_OPENAI_IMAGE_KEY", "OMB_OPENAI_API_KEY", "OPENAI_COMPAT_URL", "OPENAI_COMPAT_API_KEY"]) vi.stubEnv(key, undefined);
    return () => { vi.unstubAllEnvs(); };
  });

  const auth = { kind: "owner", via: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth;

  function routes() {
    const localDeadlines: number[] = [], vpsDeadlines: number[] = [], switchedBots: string[] = [];
    let forgotten = 0, broadcasts = 0;
    const busy = () => {
      let value = false;
      return { get: () => value, set: (next: boolean) => { value = next; } };
    };
    const sent: unknown[] = [];
    const deps = {
      store: { bots: [{ id: "uses-default" }, { id: "pinned", vpsAlias: "alpha-vps" }], patchBot: () => null, clearVoiceSelections: () => {} },
      cfg: {},
      liveCodexRefusal: () => "Codex is unavailable",
      registry: { get: () => undefined, forgetSnapshots: () => { forgotten += 1; } },
      sessions: { revalidateEmailSessions: () => {} },
      browserCleanup: { hasPendingProfile: () => false, prepare: () => { throw new Error("no profile is removed here"); }, abort: () => {}, commit: () => { throw new Error("no profile is removed here"); }, ensure: async () => true },
      browserLive: { closeAll: () => {}, closeForSession: () => {} },
      browserRuntime: { heldBy: () => undefined },
      usedBrowserSessions: new Map(),
      closeBrowser: async () => true,
      browserEngineSwitched: () => {},
      decider: { testKey: async () => ({ ok: true }) },
      sharedComputers: { close: () => {} },
      sharedComputerControl: { close: () => {} },
      hostedModels: false,
      cloudHome: false,
      composioProjectShared: () => false,
      featuresChanged: () => {},
      providerConfigs: () => ({}),
      localVmIdleMs: () => (deps.cfg.localVm?.idleTimeoutMinutes ?? 480) * 60_000,
      localVmIdles: new Map([["private", { setIdleMs: (ms: number) => localDeadlines.push(ms) }]]),
      vpsIdleMs: () => (deps.cfg.vpsIdle?.timeoutMinutes ?? 480) * 60_000,
      vpsIdles: new Map([["server", { setIdleMs: (ms: number) => vpsDeadlines.push(ms) }]]),
      vpsServerSwitched: (bot: { id: string }) => { switchedBots.push(bot.id); },
      localVmActiveThreads: new Set(),
      localVmLifecycleBusy: new Set(),
      localVmImageBusy: busy(),
      localVmModeChangeBusy: busy(),
      localVmModeChanging: () => () => {},
      providerConfigBusy: busy(),
      computerProviderConfigTransitions: new Set(),
      managedBoatOwners: () => [],
      providerOperationConflict: () => null,
      perBotLocalVmCountForModeChange: async () => 0,
      checkedModelSelection: (selection: unknown) => ({ ok: true, selection }),
      policyModelRefusal: () => undefined,
      browserSessionSpec: () => ({ command: "", env: {} }),
      configStatus: () => ({ imageGen: avatarImageStatus(deps.cfg) }),
      configForAccess: (status: unknown) => status,
      resyncOpenCodeProviderKeys: () => {},
      revokeEngineCapabilities: () => {},
      reloadProviders: async () => {},
      broadcast: (payload: unknown) => { sent.push(payload); broadcasts += 1; },
      drainQueuedSends: () => {},
    } as unknown as ConfigRouteDeps;
    const route = createConfigRoutes(deps);
    const save = async (body: Record<string, unknown>, query = "") => {
      const replies: number[] = [];
      await route({
        req: {}, res: {}, url: new URL("http://host/api/config" + query), path: "/api/config", method: "PUT", auth,
        json: (_res: unknown, status: number, payload: unknown) => { sent.push(payload); replies.push(status); },
        readBody: async () => body,
      } as unknown as Parameters<typeof route>[0]);
      return replies;
    };
    return { save, sent, localDeadlines, vpsDeadlines, switchedBots, forgotten: () => forgotten, broadcasts: () => broadcasts, cfg: deps.cfg };
  }

  function setting(id: string, { cfg, save }: Pick<ReturnType<typeof routes>, "cfg" | "save">) {
    const entry = createSettingsRegistry({
      cfg: () => cfg,
      lendingScope: () => cfg.features?.sharedComputers ? "everyone" : ownerLendingEnabled(cfg) ? "owner only" : "off",
      saveConfig: async (patch) => {
        expect(await save(patch)).toEqual([200]);
        return null;
      },
    } as RegistryDeps).find((candidate) => candidate.id === id);
    if (entry?.tier !== "safe") throw new Error(id);
    return entry;
  }

  function card(id: string, fixture: ReturnType<typeof routes>) {
    const store = new Store(() => ({ instanceId: "test", model: "model" }));
    const bot = store.createBot({ name: "Test" });
    const turn = { botId: bot.id, threadId: bot.threadId, generation: "one" };
    const host = createAppSettings({
      store, dataDir: DATA_DIR, entries: [setting(id, fixture)],
      turnOwner: () => "owner", guestDriven: () => false, language: () => "en", connectorThread: () => null,
      requestCredential: async () => { throw new Error("unexpected credential request"); },
    });
    return async (value: unknown) => {
      expect((await host.handle({ action: "set", id, value }, turn)).status).toBe(200);
      const requestId = store.messagesFor(turn.threadId).at(-1)!.card!.requestId!;
      return () => host.undo({ threadId: turn.threadId, requestId });
    };
  }

  it("refuses enabling unavailable Windows command checks and replay", () => {
    expect(() => parseConfigPatch({ safetyFloor: { enabled: true } }, "win32")).toThrow("Windows");
    expect(() => parseConfigPatch({ features: { savedSteps: true } }, "win32")).toThrow("macOS");
    expect(parseConfigPatch({ features: { savedSteps: true } }, "darwin").features?.savedSteps).toBe(true);
    expect(parseConfigPatch({ safetyFloor: { enabled: false } }, "win32").safetyFloor?.enabled).toBe(false);
  });

  it.runIf(process.platform !== "darwin")("omits saved steps where replay is unavailable", () => {
    expect(createSettingsRegistry({ cfg: () => ({}) } as RegistryDeps).some((entry) => entry.id === "desktops.savedSteps")).toBe(false);
  });

  it("restores owner-only lending when undoing shared computers", async () => {
    const fixture = routes();
    const entry = setting("computer.sharing", fixture);
    expect(entry.read()).toContain("owner");
    const before = entry.current(true);
    await entry.write(true);
    await entry.write(before);
    expect(fixture.cfg.features).not.toHaveProperty("sharedComputers");
    expect(ownerLendingEnabled(loadConfig())).toBe(true);
  });

  it("reports ask and restores the implicit sharing mode on Undo", async () => {
    const fixture = routes();
    await fixture.save({ features: { skillsLibrary: true } });
    const entry = setting("bots.shareLearnedSkills", fixture);
    expect(entry.read()).toBe("ask");
    const before = entry.current("auto");
    await entry.write("auto");
    await entry.write(before);
    expect(fixture.cfg.features).not.toHaveProperty("shareLearnedSkills");
    expect(entry.read()).toBe("ask");
  });

  it("returns first-time model and template choices to automatic on Undo", async () => {
    const fixture = routes();
    for (const [id, change] of [["bots.defaultModel", { instanceId: "codex", model: "chosen" }], ["bots.newBotTemplate", { profile: { name: "New" } }]] as const) {
      const entry = setting(id, fixture);
      const before = entry.current(change);
      expect(before).toBeNull();
      await entry.write(change);
      await entry.write(before);
      expect(fixture.cfg.defaultModelSelection).toBeUndefined();
      expect(fixture.cfg.newBotDefaults).toBeUndefined();
      expect(loadConfig().defaultModelSelection).toBeUndefined();
    }
  });

  it("clears the effective default immediately when replacing a template without a model", async () => {
    const fixture = routes();
    const chosen = { instanceId: "codex", model: "chosen" };
    await setting("bots.defaultModel", fixture).write(chosen);
    const template = setting("bots.newBotTemplate", fixture);
    const before = template.current({});
    await template.write({ profile: {} });
    expect(fixture.cfg.defaultModelSelection).toBeUndefined();
    expect(loadConfig().defaultModelSelection).toBeUndefined();
    await template.write(before);
    expect(fixture.cfg.defaultModelSelection).toEqual(chosen);
    expect(loadConfig().defaultModelSelection).toEqual(chosen);
  });

  it.each([false, true])("updates the running workspace URL while respecting independent credentials (%s)", async (independent) => {
    const { cfg, save } = routes();
    const old = "https://old.example.test/v1", url = "https://new.example.test/v1";
    const entry = { driver: "openai-compat", config: { url: old, model: "running", ...(independent ? { key: "private" } : {}) } };
    saveConfig({ openaiCompat: { url: old, key: "shared" }, instances: { openaiCompat: entry } });
    Object.assign(cfg, loadConfig());
    saveConfig({ instances: { openaiCompat: { ...entry, config: { ...entry.config, model: "pending" } } } });
    expect(await save({ openaiCompat: { url } })).toEqual([200]);
    const active = instanceConfigs(cfg).openaiCompat;
    expect(active.config).toMatchObject({ url: independent ? old : url, model: "running" });
    expect(active.environment?.OPENAI_COMPAT_API_KEY).toBe(independent ? undefined : "shared");
  });

  it("restores the local default instance address on workspace URL undo", async () => {
    const fixture = routes();
    const url = "http://127.0.0.1:11434/v1";
    saveConfig({ instances: { openaiCompat: { driver: "openai-compat", config: { url, model: "local" } } } });
    Object.assign(fixture.cfg, loadConfig());
    const undo = await card("providers.openaiCompat.url", fixture)("http://127.0.0.1:1234/v1");
    expect(fixture.cfg.instances?.openaiCompat.config).not.toHaveProperty("url");
    expect(await undo()).toMatchObject({ state: "undone" });
    for (const cfg of [fixture.cfg, loadConfig()]) {
      expect(cfg.openaiCompat?.url).toBeUndefined();
      expect(OpenAICompatDriver.decodeConfig(instanceConfigs(cfg).openaiCompat.config)).toMatchObject({ url, model: "local" });
    }
  });

  it("refuses workspace URL undo after a separate default instance address edit", async () => {
    const fixture = routes();
    const entry = { driver: "openai-compat", config: { url: "http://127.0.0.1:11434/v1" } };
    saveConfig({ instances: { openaiCompat: entry } });
    Object.assign(fixture.cfg, loadConfig());
    const undo = await card("providers.openaiCompat.url", fixture)("http://127.0.0.1:1234/v1");
    const url = "http://127.0.0.1:8080/v1";
    saveConfig({ instances: { openaiCompat: { ...entry, config: { url } } } });
    Object.assign(fixture.cfg, loadConfig());
    expect(await undo()).toMatchObject({ state: "invalid", status: 409, stale: true });
    expect(loadConfig().instances?.openaiCompat.config).toEqual({ url });
  });

  it("writes only the model and never a desktop credential", async () => {
    const fixture = routes();
    fixture.cfg.openaiCompat = { key: "synthetic-desktop-key" };
    const entry = setting("providers.openaiCompat.model", fixture);
    const before = entry.current("local");
    await entry.write("local");
    expect(JSON.parse(readFileSync(DATA_DIR + "/config.json", "utf8")).openaiCompat).toEqual({ model: "local" });
    await entry.write(before);
    expect(loadConfig().openaiCompat?.model).toBeUndefined();
  });

  it.each(["gateway-old", "gateway-new"])("rejects the desktop credential %s as an image model", async (model) => {
    vi.stubEnv("OMB_CUSTOM_IMAGE_KEY", "gateway-old");
    const { cfg, save } = routes();
    Object.assign(cfg, loadConfig());
    const imageGen = { primary: { provider: "custom", model }, ...(model === "gateway-new" ? { customApiKey: model } : {}) };
    await expect(save({ imageGen }, "?secretStorage=external")).rejects.toMatchObject({ status: 400 });
    expect(loadConfig().imageGen).not.toHaveProperty("primary");
  });

  it("scrubs all stored image models when rotating a desktop credential", async () => {
    vi.stubEnv("OMB_CUSTOM_IMAGE_KEY", "gateway-old");
    const { cfg, save, sent } = routes();
    const slot = { provider: "custom", model: "gateway-old" };
    mkdirSync(DATA_DIR, { recursive: true });
    const path = DATA_DIR + "/config.json";
    writeFileSync(path, JSON.stringify({ imageGen: { primary: slot, fallback: slot, customModel: slot.model } }));
    Object.assign(cfg, loadConfig());
    expect(await save({ imageGen: { customApiKey: "gateway-new" } }, "?secretStorage=external")).toEqual([200]);
    expect(readFileSync(path, "utf8")).not.toContain("gateway-");
    expect(loadConfig().imageGen?.customApiKey).toBe("gateway-new");
    expect(JSON.stringify([sent, avatarImageStatus(loadConfig())])).not.toContain("gateway-old");
  });

  it.each(["imageGen", "openai"])("removes retired %s keys from image models before replying and broadcasting", async (provider) => {
    const fixture = routes();
    const slot = { provider: "custom", model: "gateway-old" };
    const models = { primary: slot, fallback: slot, customModel: slot.model };
    const data = { imageGen: models, [provider]: { ...provider === "imageGen" ? models : {}, key: slot.model } };
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(`${DATA_DIR}/config.json`, JSON.stringify(data));
    Object.assign(fixture.cfg, loadConfig());
    expect(await fixture.save({ [provider]: { key: "gateway-new" } })).toEqual([200]);
    expect(fixture.sent).toHaveLength(2);
    expect(JSON.stringify(fixture.sent)).not.toContain(slot.model);
    expect(JSON.stringify(fixture.cfg.imageGen)).not.toContain(slot.model);
  });

  it("treats hidden image models as unset in settings, snapshots and conflict checks", () => {
    const fixture = routes();
    const slot = { provider: "custom" as const, model: "gateway-old" };
    fixture.cfg.imageGen = { primary: slot, fallback: slot, customModel: slot.model, customApiKey: slot.model };
    const entry = setting("ai.images", fixture);
    const change = { primary: { provider: "custom", model: "first" }, fallback: null };
    const before = entry.current(change);
    expect(entry.read()).not.toContain(slot.model);
    expect(before).toEqual({ primary: { provider: "custom" }, fallback: { provider: "custom" }, customModel: null });
    expect(entry.undoTag!(before)).not.toContain(slot.model);
    expect(fixture.cfg.imageGen.primary?.model).toBe(slot.model);
  });

  it("never restores a hidden remembered image key on undo after rotation", async () => {
    vi.stubEnv("OMB_CUSTOM_IMAGE_KEY", undefined);
    const fixture = routes();
    mkdirSync(DATA_DIR, { recursive: true });
    const path = DATA_DIR + "/config.json";
    writeFileSync(path, JSON.stringify({ imageGen: { primary: { provider: "custom" }, customModel: "gateway-old", customApiKey: "gateway-old" } }));
    Object.assign(fixture.cfg, loadConfig());
    const undo = await card("ai.images", fixture)({ primary: { provider: "custom", model: "normal" } });
    await fixture.save({ imageGen: { customApiKey: "gateway-new" } });
    expect(await undo()).toMatchObject({ state: "undone" });
    expect(readFileSync(path, "utf8")).not.toContain("gateway-old");
    expect(JSON.stringify(fixture.sent)).not.toContain("gateway-old");
  });

  it.each([["primary", "old"], ["fallback", undefined]] as const)("undoes the custom model remembered from the %s slot", async (slot, customModel) => {
    const fixture = routes();
    const original = { primary: { provider: "custom" }, ...(customModel ? { customModel } : {}) };
    expect(await fixture.save({ imageGen: original })).toEqual([200]);
    const entry = setting("ai.images", fixture);
    const change = { [slot]: { provider: "custom", model: "new" } };
    const before = entry.current(change);
    await entry.write(change);
    expect(fixture.cfg.imageGen?.customModel).toBe("new");
    await entry.write(before);
    expect(loadConfig().imageGen).toEqual(original);
    expect(fixture.cfg.imageGen).toEqual(original);
  });

  it("restores a custom primary without losing the remembered fallback on undo", async () => {
    const fixture = routes();
    const primary = { provider: "custom", model: "first" };
    const fallback = { provider: "custom", model: "second" };
    await fixture.save({ imageGen: { primary } });
    await fixture.save({ imageGen: { fallback } });
    await fixture.save({ imageGen: { fallback: { provider: "custom" } } });
    const undo = await card("ai.images", fixture)({ primary: { provider: "custom", model: "third" } });
    expect(await undo()).toMatchObject({ state: "undone" });
    expect(imageSlots(loadConfig())).toEqual({ primary, fallback });
    expect(fixture.cfg.imageGen?.customModel).toBe("second");
  });

  it("preserves a later remembered image model when undoing a provider switch", async () => {
    const fixture = routes();
    const primary = { provider: "custom", model: "first" };
    await fixture.save({ imageGen: { primary } });
    const undo = await card("ai.images", fixture)({ primary: { provider: "openai" } });
    const fallback = { provider: "custom", model: "later" };
    await fixture.save({ imageGen: { fallback } });
    expect(await undo()).toMatchObject({ state: "undone" });
    expect(loadConfig().imageGen).toEqual({ primary, fallback, customModel: "later" });
  });

  it("restores an unset remembered model alongside a custom image slot", async () => {
    const fixture = routes();
    const primary = { provider: "custom", model: "first" };
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(DATA_DIR + "/config.json", JSON.stringify({ imageGen: { primary } }));
    Object.assign(fixture.cfg, loadConfig());
    const undo = await card("ai.images", fixture)({ primary: { provider: "custom", model: "third" } });
    expect(await undo()).toMatchObject({ state: "undone" });
    expect(loadConfig().imageGen).toEqual({ primary });
  });

  it("undoes only the image limit after removing a desktop key", async () => {
    const fixture = routes();
    fixture.cfg.imageGen = { key: "synthetic-desktop-key", complexity: "high" };
    const entry = setting("ai.images", fixture);
    const change = { maxPerTurn: 8 };
    const before = entry.current(change);
    await entry.write(change);
    delete fixture.cfg.imageGen?.key;
    await entry.write(before);
    expect(before).toEqual({ maxPerTurn: null });
    expect(loadConfig().imageGen).not.toHaveProperty("key");
    expect(fixture.cfg.imageGen).toEqual({ complexity: "high" });
  });

  it.each(["decisions", undefined] as const)("undoes a decision model together with its %s API choice", async (openrouterApi) => {
    const fixture = routes();
    const original = { openrouterModel: "vendor/old", openrouterApi };
    await fixture.save({ decider: original });
    const entry = setting("ai.routing", fixture);
    const change = { openrouterModel: "vendor/new" };
    const before = entry.current(change);
    await entry.write(change);
    expect(fixture.cfg.decider?.openrouterApi).toBe("chat");
    await entry.write(before);
    expect(loadConfig().decider).toEqual(original);
    expect(fixture.cfg.decider).toEqual(original);
  });

  it.each([["tts", "baseUrl"], ["decider", "baseUrl"], ["decider", "openrouterBaseUrl"], ["decider", "workersAiBaseUrl"]] as const)(
    "removes the first %s.%s override on Undo", async (section, field) => {
      const fixture = routes();
      const entry = setting(section === "tts" ? "voice.baseUrl" : "ai.routing", fixture);
      const url = "https://example.test/v1";
      const change = section === "tts" ? url : { [field]: url };
      const before = entry.current(change);
      await entry.write(change);
      expect(fixture.cfg[section]).toHaveProperty(field, url);
      await entry.write(before);
      expect(fixture.cfg[section]).not.toHaveProperty(field);
      expect(loadConfig()[section]).not.toHaveProperty(field);
    },
  );

  it("refuses to undo a routing pause after another card explicitly switched the provider off", async () => {
    const fixture = routes();
    fixture.cfg.decider = { key: "synthetic-desktop-key", enabled: true, provider: "jev" };
    const set = card("ai.routing", fixture);
    const undo = await set({ enabled: false });
    await set({ provider: "off" });
    expect(await undo()).toMatchObject({ state: "invalid", status: 409, stale: true });
    expect(describeDecider(fixture.cfg).enabled).toBe(false);
    expect(loadConfig().decider).toMatchObject({ enabled: false, provider: "off" });
  });

  it("restores an off provider after undoing decision activation", async () => {
    const fixture = routes();
    await fixture.save({ decider: { provider: "off" } });
    fixture.cfg.decider!.key = "synthetic-desktop-key";
    const entry = setting("ai.routing", fixture);
    const before = entry.current({ enabled: true });
    await entry.write({ enabled: true });
    expect(fixture.cfg.decider?.provider).toBeUndefined();
    await entry.write(before);
    expect(loadConfig().decider).toEqual({ provider: "off" });
  });

  it.each(["roomRouting", "turnEffort", "openrouterApi"])("checks only the routing card's affected fields after changing %s", async (field) => {
    const fixture = routes();
    fixture.cfg.decider = { customKey: "synthetic-desktop-key", jobs: { roomRouting: true } };
    const value = { openrouterModel: "vendor/model", jobs: { turnEffort: true } };
    const undo = await card("ai.routing", fixture)(value);
    const change = field === "openrouterApi" ? { openrouterApi: "decisions" } : { jobs: { [field]: false } };
    expect(await fixture.save({ decider: change })).toEqual([200]);
    const result = await undo();
    if (field === "roomRouting") {
      expect(result).toEqual({ claimed: true, state: "undone" });
      expect(loadConfig().decider).toEqual({ jobs: { roomRouting: false } });
    } else {
      expect(result).toMatchObject({ state: "invalid", status: 409, stale: true });
      expect(loadConfig().decider).toMatchObject(change);
    }
  });

  it("removes a deleted browser from the running template without reloading other defaults", async () => {
    const { cfg, save } = routes();
    const template = { profile: { name: "Current", browserProfile: "client" }, memory: {}, skills: [], routines: [] };
    await save({ newBotDefaults: template });
    saveConfig({ newBotDefaults: { ...template, profile: { ...template.profile, name: "Pending" } } });
    expect(await save({ browserProfiles: [] })).toEqual([200]);
    expect(loadConfig().newBotDefaults?.profile).toEqual({ name: "Pending" });
    expect(cfg.newBotDefaults?.profile).toEqual({ name: "Current" });
  });

  it("keeps unrelated file edits pending when saving a language or a neighboring flag", async () => {
    const { cfg, save } = routes();
    cfg.features = { browser: true };
    saveConfig({ features: { browser: false }, localVm: { idleTimeoutMinutes: 25 } });
    expect(await save({ language: "de" })).toEqual([200]);
    expect(await save({ features: { threadTabs: true } })).toEqual([200]);
    expect(cfg.localVm).toBeUndefined();
    expect(cfg.features).toEqual({ browser: true, threadTabs: true });
    expect(loadConfig().features).toMatchObject({ browser: false, threadTabs: true });
  });

  it("checks Codex availability before changing the live provider", async () => {
    expect(await routes().save({ live: { provider: "codex" } })).toEqual([403]);
  });

  it("leaves usage caps to their dedicated endpoint", async () => {
    const { save } = routes();
    saveConfig({ usageCaps: { server: { monthlyTokens: 2000 }, stops: "everything" } });
    expect(await save({ usageCaps: { server: { dailyTokens: 5000 } } })).toEqual([400]);
    expect(loadConfig().usageCaps).toEqual({ server: { monthlyTokens: 2000 }, stops: "everything" });
  });

  it.each(["agentsToolBridge", "llmThreadTitles", "phonePush"])("does not accept the inactive %s switch", async (name) => {
    expect(await routes().save({ features: { [name]: true } })).toEqual([400]);
  });

  it("persists the validated swarm parallelism", async () => {
    expect(await routes().save({ burst: { maxParallel: 2 } })).toEqual([200]);
    expect(loadConfig().burst?.maxParallel).toBe(2);
  });

  it("re-arms only timers belonging to the changed idle setting", async () => {
    const { save, localDeadlines, vpsDeadlines } = routes();
    expect(await save({ vpsIdle: { timeoutMinutes: 1440 } })).toEqual([200]);
    expect(vpsDeadlines).toEqual([1440 * 60_000]);
    expect(localDeadlines).toEqual([]);
    expect(await save({ localVm: { idleTimeoutMinutes: 5 } })).toEqual([200]);
    expect(localDeadlines).toEqual([5 * 60_000]);
    expect(vpsDeadlines).toEqual([1440 * 60_000]);
  });

  it("keeps both decision budgets after retrying a concurrent settings save", async () => {
    const { cfg, save } = routes();
    const effortPatch = { decider: { timeouts: { turnEffortMs: 1_000 } } };
    expect(await Promise.all([
      save({ decider: { timeouts: { roomRoutingMs: 2_500 } } }),
      save(effortPatch),
    ])).toEqual([[200], [409]]);
    expect(await save(effortPatch)).toEqual([200]);
    const timeouts = { roomRoutingMs: 2_500, turnEffortMs: 1_000 };
    await expect(save({ decider: { timeouts: { roomRoutingMs: 49 } } })).rejects.toThrow("decider.timeouts.roomRoutingMs");
    expect(cfg.decider?.timeouts).toEqual(timeouts);
    expect(loadConfig().decider?.timeouts).toEqual(timeouts);
  });

  it("restores the ai.routing Undo snapshot and clears a timeout override it did not contain", async () => {
    const { cfg, save } = routes();
    const roomTimeout = { roomRoutingMs: 2_500 };
    expect(await save({ decider: { timeouts: roomTimeout } })).toEqual([200]);
    const entry = setting("ai.routing", { cfg, save });

    const change = entry.value.parse({ timeouts: { turnEffortMs: 1_000 } });
    const before = entry.current(change);
    expect(await entry.write(change)).toBeNull();
    expect(loadConfig().decider?.timeouts).toEqual({ ...roomTimeout, turnEffortMs: 1_000 });

    expect(await entry.write(before)).toBeNull();
    expect(loadConfig().decider?.timeouts).toEqual(roomTimeout);
    expect(describeDecider(cfg).timeouts).toEqual({ ...roomTimeout, turnEffortMs: 1_500 });
  });

  it("switches only bots that use the default VPS server when the default SSH alias changes", async () => {
    const { save, switchedBots } = routes();
    expect(await save({ vps: { sshAlias: "alpha-vps" } })).toEqual([200]);
    expect(switchedBots).toEqual(["uses-default"]);
    expect(await save({ vps: { sshAlias: "alpha-vps" } })).toEqual([200]);
    expect(switchedBots).toEqual(["uses-default"]);
  });

  it("keeps every engine's status through a save of what the app shows", async () => {
    const { save, forgotten, broadcasts, cfg } = routes();
    expect(await save({ onboarding: { hintsSeen: ["welcome"] } })).toEqual([200]);
    expect(await save({ profile: { name: "Ada" }, language: "de" })).toEqual([200]);
    expect(cfg).toMatchObject({ onboarding: { hintsSeen: ["welcome"] }, profile: { name: "Ada" }, language: "de" });
    expect(broadcasts()).toBe(2);
    expect(forgotten()).toBe(0);
  });

  it("reads every engine again after a save that can reach one, alone or beside what the app shows", async () => {
    const { save, forgotten } = routes();
    expect(await save({ groq: { url: "http://127.0.0.1:9/v1" } })).toEqual([200]);
    expect(forgotten()).toBe(1);
    expect(await save({ onboarding: { reelSeen: true }, features: { claudeUserMcp: true } })).toEqual([200]);
    expect(forgotten()).toBe(2);
    expect(await save({ context: { autoCompact: false } })).toEqual([200]);
    expect(forgotten()).toBe(3);
  });
});
