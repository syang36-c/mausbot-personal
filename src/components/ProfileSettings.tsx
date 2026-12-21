import { useEffect, useRef, useState } from "react";
import { api, type ConfigStatus } from "@/state/store";
import { t } from "@/lib/i18n";
import { avatarMarks } from "@/lib/avatar-marks";
import { saveTeamProfile } from "@/lib/own-profile";
import { IMAGE_MAX_BYTES, imageAttachmentFromFile, isImageFile } from "@/lib/composer-attachments";
import type { LocaleKey } from "@/locales";
import { botAvatarUrlFromStoredPath } from "../../shared/bot-avatar";
import { AboutMeSettings } from "./AboutMeSettings";
import { EveryBotRules } from "./EveryBotRules";
import { SETTINGS_INPUT, SettingsField } from "./SettingsPrimitives";
import { profileInitials } from "@/lib/profile-name";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { serverFetch } from "@/lib/relay-server";

// DISPLAY_NAME_MAX in server/host/person-names.ts, which PUT /api/me holds a member's name to.
const MEMBER_NAME_MAX = 60;
const PHOTO_MIN_SIDE = 64;
const PHOTO_MAX_SIDE = 8192;
/** What is stored is always this square WebP, drawn fresh: the original's metadata (location, camera) never leaves the picker. */
const PHOTO_STORED_SIDE = 512;

type PhotoDraft = { file: File; previewUrl: string; width: number; height: number; zoom: number };

/** Checked before the picture is even decoded; null when the file may become a draft. */
export function profilePhotoFileProblem(file: { type: string; size: number }): LocaleKey | null {
  if (!isImageFile(file)) return "settings.profile.avatar.invalidType";
  if (file.size > IMAGE_MAX_BYTES) return "settings.profile.avatar.tooLarge";
  return null;
}

export function profilePhotoSizeProblem(width: number, height: number): LocaleKey | null {
  if (width < PHOTO_MIN_SIDE || height < PHOTO_MIN_SIDE) return "settings.profile.avatar.tooSmall";
  if (width > PHOTO_MAX_SIDE || height > PHOTO_MAX_SIDE) return "settings.profile.avatar.tooLargeDimensions";
  return null;
}

async function withImage<T>(file: File, use: (image: HTMLImageElement) => T | Promise<T>): Promise<T> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("invalid-image"));
      element.src = url;
    });
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) throw new Error("invalid-image");
    return await use(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The centred square the zoom slider previews. */
function croppedPhoto(file: File, zoom: number): Promise<File> {
  return withImage(file, async (image) => {
    const side = Math.min(image.naturalWidth, image.naturalHeight) / Math.max(1, zoom);
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_STORED_SIDE;
    canvas.height = PHOTO_STORED_SIDE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas-unavailable");
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, PHOTO_STORED_SIDE, PHOTO_STORED_SIDE);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("image-encode-failed")), "image/webp", 0.9));
    return new File([blob], "profile-photo.webp", { type: "image/webp" });
  });
}

/** The person's own picture beside their name in the sidebar. Kept in the app's attachment store; "" removes it. */
function ProfilePhoto({ initials }: { initials: string }) {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields), dispatch = useStoreDispatch();
  const avatarUrl = state.config?.profile?.avatarUrl ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PhotoDraft | null>(null);
  const draftRef = useRef<PhotoDraft | null>(null);
  const replaceDraft = (next: PhotoDraft | null) => {
    const previous = draftRef.current;
    if (previous && previous.previewUrl !== next?.previewUrl) URL.revokeObjectURL(previous.previewUrl);
    draftRef.current = next;
    setDraft(next);
  };
  useEffect(() => () => {
    if (draftRef.current) URL.revokeObjectURL(draftRef.current.previewUrl);
  }, []);
  const own = Boolean(state.config?.team) || state.config?.ownProfile === true;
  const store = async (next: string) => {
    const profile = own
      ? await saveTeamProfile({ avatarUrl: next })
      : (await api<ConfigStatus>("/api/config", { method: "PUT", body: JSON.stringify({ profile: { avatarUrl: next } }) })).profile;
    dispatch({ type: "profileSaved", profile: { avatarUrl: profile?.avatarUrl } });
  };
  const pick = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const fileProblem = profilePhotoFileProblem(file);
    if (fileProblem) return setError(t(fileProblem));
    void withImage(file, (image) => ({ width: image.naturalWidth, height: image.naturalHeight })).then(({ width, height }) => {
      const sizeProblem = profilePhotoSizeProblem(width, height);
      if (sizeProblem) return setError(t(sizeProblem));
      replaceDraft({ file, previewUrl: URL.createObjectURL(file), width, height, zoom: 1 });
    }, () => setError(t("settings.profile.avatar.invalidType")));
  };
  const save = (current: PhotoDraft) => {
    setBusy(true);
    setError(null);
    void croppedPhoto(current.file, current.zoom)
      .then((cropped) => imageAttachmentFromFile(cropped))
      .then((saved) => {
        const next = saved ? botAvatarUrlFromStoredPath(saved.path) : null;
        if (!next) throw new Error("avatar");
        return store(next);
      })
      .then(() => replaceDraft(null), () => setError(t("settings.profile.avatar.saveError")))
      .finally(() => setBusy(false));
  };
  const remove = () => {
    setError(null);
    void store("").catch(() => setError(t("settings.profile.avatar.saveError")));
  };

  return (
    <>
      <div className="flex items-center gap-3">
        {draft ? (
          <div className="flex w-full flex-col gap-2 rounded-lg border border-hairline/40 bg-inset p-2">
            <div className="flex items-center gap-3">
              <div className="size-16 shrink-0 overflow-hidden rounded-full bg-raised">
                <img src={draft.previewUrl} alt="" className="size-full object-cover" style={{ transform: `scale(${draft.zoom})` }} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-ink">{t("settings.profile.avatar.cropTitle")}</div>
                <div className="text-[11px] text-ink-secondary">{draft.width} × {draft.height}px</div>
                <label className="mt-1 block text-[11px] text-ink-secondary">{t("settings.profile.avatar.zoom")}
                  <input aria-label={t("settings.profile.avatar.zoom")} type="range" min="1" max="2.5" step="0.05" value={draft.zoom} onChange={(event) => replaceDraft({ ...draft, zoom: Number(event.target.value) })} className="ml-2 w-28 align-middle accent-accent" />
                </label>
              </div>
              <button type="button" className="rounded-md px-2 py-1 text-[12px] text-ink-secondary hover:bg-control" onClick={() => replaceDraft(null)}>{t("settings.profile.avatar.cancel")}</button>
              <button type="button" className="rounded-md bg-control px-2 py-1 text-[12px] text-ink hover:bg-raised-hover" disabled={busy} onClick={() => save(draft)}>{t("settings.profile.avatar.save")}</button>
            </div>
          </div>
        ) : avatarUrl ? <img {...avatarMarks("person", "picture")} src={avatarUrl} alt="" className="size-10 rounded-full object-cover" />
          : <span {...avatarMarks("person", "initials")} aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-[14px] font-medium leading-[18px] text-ink-secondary">{initials}</span>}
        <label className="ui-button ui-button-md cursor-pointer rounded-full">
          {busy ? t("settings.profile.avatar.uploading") : t(avatarUrl ? "settings.profile.avatar.change" : "settings.profile.avatar.choose")}
          <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="sr-only" disabled={busy} onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = "";
            pick(file);
          }} />
        </label>
        {avatarUrl && !draft && <button type="button" data-danger="" className="settings-quiet cursor-pointer" onClick={remove}>{t("settings.profile.avatar.remove")}</button>}
      </div>
      {error && <div role="alert" className="text-[12px] text-danger">{error}</div>}
    </>
  );
}

function useProfileField(field: "name" | "email", confirmed: string, own: boolean, member: boolean) {
  const dispatch = useStoreDispatch();
  const [draft, setDraft] = useState<string>();
  const [status, setStatus] = useState<"idle" | "invalid" | "saving" | "saved" | "error">("idle");
  const input = useRef<HTMLInputElement>(null);
  const queue = useRef(Promise.resolve());
  const revision = useRef(0);
  const value = draft ?? confirmed;
  const save = () => {
    const id = ++revision.current;
    if (field === "email" && value && !input.current?.validity.valid) {
      setStatus("invalid");
      return;
    }
    const sent = field === "name" ? value.trim() : value.trim().toLowerCase();
    setStatus("saving");
    queue.current = queue.current.then(async () => {
      if (own) {
        const profile = await saveTeamProfile({ name: sent });
        dispatch({ type: "profileSaved", profile: { name: profile.name, email: profile.email } });
      } else {
        const response = await serverFetch("/api/config", {
          method: "PUT", headers: { "content-type": "application/json" },
          body: JSON.stringify({ profile: { [field]: sent } }), signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error("Profile save failed");
        const { profile }: ConfigStatus = await response.json();
        if (!profile) throw new Error("Profile missing");
        dispatch({ type: "profileSaved", profile: { [field]: profile[field] } });
      }
      if (revision.current === id) { setDraft(undefined); setStatus("saved"); }
    }).catch(() => { if (revision.current === id) setStatus("error"); });
  };
  const label = t(field === "name" ? "settings.profile.name" : "phone.signIn.email");
  const message = `profile-${field}-status`;
  const readOnly = own && field === "email";
  return { value, control: <SettingsField label={label}>
    <input id={`profile-${field}`} ref={input} type={field === "email" ? "email" : "text"} aria-label={label} value={value}
      aria-invalid={status === "invalid"} aria-describedby={message} readOnly={readOnly}
      onChange={(event) => {
        revision.current++;
        setDraft(member ? [...event.target.value].slice(0, MEMBER_NAME_MAX).join("") : event.target.value);
        setStatus("idle");
      }}
      onBlur={readOnly ? undefined : save} placeholder={field === "name" ? label : t("common.emailPlaceholder")} className={SETTINGS_INPUT} />
    <div id={message} role="status" className="text-[12px] leading-4 empty:hidden">
      {status === "invalid" && <span role="alert" className="text-danger">{t("settings.profile.emailInvalid")}</span>}
      {status === "saving" && <span className="text-ink-secondary">{t("settings.profile.saving")}</span>}
      {status === "saved" && <span className="text-success">{t("settings.profile.saved")}</span>}
      {status === "error" && <span className="text-danger">
        {member ? <span role="alert">{t("settings.profile.displayNameError")}</span> : t("settings.profile.saveError")}{" "}
        <button type="button" className="underline" onClick={save}>{t("settings.profile.retry")}</button>
      </span>}
    </div>
  </SettingsField> };
}

export function ProfileFields() {
  const config = useStoreSelector((s) => s.config);
  const own = Boolean(config?.team) || config?.ownProfile === true;
  const name = useProfileField("name", config?.profile?.name ?? "", own, own && !config?.team);
  const email = useProfileField("email", config?.profile?.email ?? "", own, false);
  return (
    <div className="flex flex-col gap-4">
      <ProfilePhoto initials={profileInitials({ name: name.value, email: email.value })} />
      {name.control}
      {email.control}
      <AboutMeSettings />
      <EveryBotRules />
    </div>
  );
}
