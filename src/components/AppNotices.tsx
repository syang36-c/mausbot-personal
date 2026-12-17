import { useEffect, useState } from "react";
import type { CloudAccountState } from "../../electron/cloud-account.mjs";
import type { ConfigStatus } from "@/state/config-status";
import { api } from "@/state/store";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { appVersion } from "@/lib/app-links";
import { track } from "@/lib/analytics";
import { announcementConditions, announcementPlan, announcementPlatform, announcementSurface, markLaunchAnnouncement, pickAnnouncement, rememberCardSeen, reportAnnouncement, useAnnouncementCards, type SeenRecord } from "@/lib/announcements";
import { brandStatus } from "@/lib/brand";
import { cloudNoticeKind, cloudPlanView, cloudTrialNotice, cloudTrialView } from "@/lib/cloud-plan";
import { jobRoutine, useCloudIntent } from "@/lib/cloud-intent";
import { CLOUD_INTENT_GIVEN, cloudSetupStage } from "@/lib/cloud-setup";
import { cornerPopupWaits, firstChatQuiet, firstReplyPending } from "@/lib/corner-popup";
import { ADPLUG_CARD_NOTICE, ANNOUNCEMENT_NOTICE, CLOUD_INTRO, CLOUD_NOTICE, CLOUD_OFFER_NOTICE, CLOUD_TRIAL_NOTICE, dismissNotice, dismissNotices, GROK_MOVE_NOTICE, launchNotice, markLaunchNotice, MODELGO_CARD_NOTICE, nextNotice, noticeSeen, PHONE_UPDATE_NOTICE, phoneUpdateHint, PRODUCT_HUNT_NOTICE, TOGETHER_NOTICE, SIMPLE_MODE_NOTICE, STAR_NOTICE, TEAMS_NOTICE, TWO_PLACES_NOTICE, UPDATES_CONSENT_NOTICE, usedBefore, TEAM_NEWS_NOTICE, WHATS_NEW_COVERS, WHATS_NEW_NOTICE } from "@/lib/notices";
import { rememberNoticeSeen } from "@/lib/announcement-history";
import { reportTeams, teamsAction } from "@/lib/teams-whats-new";
import { useTwoPlaces } from "@/lib/two-places";
import { togetherSlideShown, useTogetherNoticeDrawn, useTogetherNoticeDue } from "@/lib/places-together";
import { SIMPLE_ONLY } from "@/lib/simple-only";
import { useAdvancedBackDue, useNewLookDue } from "@/lib/new-look";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useSimpleModePromptSeen } from "@/lib/simple-mode-prompt";
import { askServerSetup } from "@/lib/server-setup-request";
import { reportWhatsNew, serverSetupHere, togetherSlideDue, WHATS_NEW_SOURCES, whatsNewCarousel, type WhatsNewAction, type WhatsNewSlide } from "@/lib/whats-new";
import { cloudSignInDue, welcomeFinishedThisLaunch, type WelcomeViewer } from "@/lib/onboarding";
import { launchDialogShown, markLaunchDialog } from "@/lib/launch-dialogs";
import { useUpdaterState } from "@/lib/updater";
import { phonePairingSettingsAction } from "@/lib/phone-pairing";
import { activeLocale } from "@/lib/i18n";
import { AnnouncementCard, announcementPlaceAction } from "./AnnouncementCard";
import { engineReady } from "./EngineLibrary";
import { CLOUD_NOTICE_CARD, cloudNoticeStep, CloudNoticeCard } from "./CloudNotice";
import { useMoveQuiet } from "./CloudSendStrip";
import { CloudTrialNoticeCard, useCloudPlanSnapshot } from "./CloudTrialNotice";
import { GrokMovePopup, reportGrokMovePopup, type GrokMovePopupAction } from "./GrokMovePopup";
import { GrokMoveDialog } from "./lazy-screens";
import { openKeySettings } from "./keys/key-focus";
import { useDesktopNotices, useOtherDialogOpen } from "./notice-dialogs";
import { localDesktopPage } from "./onboarding/welcome-viewer";
import { UpdatesConsentDialog, updatesConsentBridge, useUpdatesConsent } from "./UpdatesConsent";
import { useMausBotWelcomeDue } from "./MausBotWelcome";
import { NewLookNotice, reportNewLook } from "./NewLookNotice";
import { PhoneUpdateCard, phonesToTell, useRetiredLinkPhones } from "./PhoneUpdateNotice";
import { reportSimpleModePrompt, SimpleModePrompt } from "./SimpleModePrompt";
import { TwoPlacesCard } from "./TwoPlacesCard";
import { TogetherNotice } from "./TogetherNotice";
import { TeamsPopup } from "./whats-new/TeamsPopup";
import { TeamNewsPopup } from "./whats-new/TeamNewsPopup";
import { teamNewsSlides } from "@/lib/team-news";
import { WhatsNewPopup } from "./whats-new/WhatsNewPopup";

const trialKey = (trial: { state: string; endsAt: number }) => `${trial.state}:${trial.endsAt}`;
/** A first run lands in its Chief's chat, whose first messages arrive one at a time; the Grok Bot popup follows them. */
const FIRST_MESSAGES_MS = 6_000;

export function AppNotices({ quiet = false, viewer = null, now = Date.now }: { quiet?: boolean; viewer?: WelcomeViewer | null; now?: () => number }) {
  const {
    config, connected, routines, liveCall, enginesKnown, hasReadyEngine,
    existing, firstChat, firstChatQuietNow,
    no_api_key, one_bot_only, no_routine,
  } = useStoreSelector((s) => ({
    config: s.config,
    connected: s.connected,
    routines: s.routines,
    liveCall: Boolean(s.liveCall && s.liveCall.status !== "ended"),
    enginesKnown: s.instances.length > 0,
    hasReadyEngine: s.instances.some(engineReady),
    existing: usedBefore(s.bots),
    firstChat: firstReplyPending(s),
    firstChatQuietNow: firstChatQuiet(s),
    ...announcementConditions(s),
  }), sameFields);
  const dispatch = useStoreDispatch();
  const remote = window.ogb?.remoteClient?.active === true;
  const local = localDesktopPage();
  const bridge = !remote && local ? window.ogb?.cloudAccount : undefined;
  const desktop = remote ? undefined : window.ogb?.desktopNotices;
  const desktopState = useDesktopNotices(desktop);
  // Asked once main has restored the Cloud sign-in, which it waits for before answering desktopState.
  const planBridge = !remote && (bridge || (viewer?.cloudHome && (desktopState || !desktop))) ? window.ogb?.cloudPlan : undefined;
  const [account, setAccount] = useState<CloudAccountState | null>(null);
  const plan = useCloudPlanSnapshot(planBridge);
  const [organization, setOrganization] = useState<boolean | null>(window.ogb?.organization ? null : false);
  const [closed, setClosed] = useState(false);
  const [trialOpen, setTrialOpen] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [simpleShown, setSimpleShown] = useState(false);
  const [announcementShown, setAnnouncementShown] = useState<string | null>(null);
  const [grokShown, setGrokShown] = useState(false);
  const [grokOpen, setGrokOpen] = useState(false);
  const [grokLanded, setGrokLanded] = useState(false);
  const consentHere = (local || viewer?.cloudHome === true) && brandStatus().source !== "file";
  const consent = useUpdatesConsent(consentHere ? updatesConsentBridge() : undefined);
  const [consentDone, setConsentDone] = useState(false);
  const updater = useUpdaterState();
  const intent = useCloudIntent();
  const moving = useMoveQuiet(now);
  const mausBot = useMausBotWelcomeDue(viewer);
  // Bots in two places: this computer's page only, where main knows what lives here.
  const two = useTwoPlaces();
  // Together by default: this computer's page only, where the one list is; never during a live call.
  const togetherDue = useTogetherNoticeDue();
  // While the notice of the default is due, or main has not said yet whether it is, the bots of this computer and My
  // Cloud are about to work together: no suggestion to move them to My Cloud goes ahead of it.
  const cloudHeld = two.suggest?.kind === "cloud" && togetherDue !== false;
  const twoFact = !local || two.suggest === null || (cloudHeld && togetherDue === true) ? false : two.suggest === undefined || cloudHeld ? null : true;
  // Once drawn it stays until closed, though main stops calling it due as soon as one of its switches is used.
  const [togetherOpen, setTogetherOpen] = useState(false);
  // The notice's slide in What's new, kept in this page's carousel once shown there (main stops calling it due then).
  const togetherDrawn = useTogetherNoticeDrawn();
  const [togetherSlideKept, setTogetherSlideKept] = useState(false);
  const togetherFact = togetherOpen ? true : remote || !local || togetherDue === false ? false : togetherDue === null || liveCall ? null : true;
  // Phones whose older app lost its way in: this computer's own page only, never a Cloud, a server's page or client mode.
  const linkPhones = useRetiredLinkPhones(!remote && local);
  useEffect(() => {
    if (!bridge) return;
    let active = true, updated = false;
    const unsubscribe = bridge.onState(next => { updated = true; if (active) setAccount(next); });
    void bridge.state().then(next => { if (active && !updated) setAccount(next); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [bridge]);
  useEffect(() => {
    const org = window.ogb?.organization;
    if (!org) return;
    let active = true;
    const read = (next: { status: string; organization?: unknown }) => { if (active) setOrganization(next.status !== "signed-out" && Boolean(next.organization)); };
    const unsubscribe = org.onState(read);
    void org.state().then(read, () => { if (active) setOrganization(false); });
    return () => { active = false; unsubscribe(); };
  }, []);
  const view = bridge ? cloudPlanView(account) : null;
  const record = config?.onboarding;
  const trialDue = cloudTrialNotice(plan);
  const branded = brandStatus().source === "file", team = Boolean(config?.team);
  const whatsNewSeen = noticeSeen(record, WHATS_NEW_NOTICE) || Boolean(desktopState?.seen.includes(WHATS_NEW_NOTICE));
  const togetherSlide = togetherSlideDue({ here: local && !remote && !branded, due: togetherDue, drawn: togetherDrawn, kept: togetherSlideKept });
  const whatsNewHere = !branded && !whatsNewSeen && (local || !window.ogb);
  useEffect(() => {
    if (whatsNewSeen && desktopState && !desktopState.seen.includes(WHATS_NEW_NOTICE)) void desktop?.seen(WHATS_NEW_NOTICE).catch(() => {});
  }, [whatsNewSeen, desktopState]);
  const consentDue = consent.state?.available === true && consent.state.due && !consentDone;
  const consentBlocked = useOtherDialogOpen(consentDue) || liveCall;
  const consentFact = !consentHere || consentDone ? false : consent.state === undefined ? null : consentDue ? (consentBlocked ? null : true) : false;
  // Every page with the app's chrome, desktop or Cloud, new install or not: once per browser, as the mode is. With Simple
  // the only mode, its place goes to the word about the new look, only where Advanced was on; a browser put back on
  // Advanced gets the word that it is back there instead.
  const promptSeen = useSimpleModePromptSeen(), newLookDue = useNewLookDue(), backDue = useAdvancedBackDue(), advanced = useAdvancedMode();
  const advancedBack = backDue && advanced;
  const simpleDue = SIMPLE_ONLY ? newLookDue : advancedBack || !promptSeen;
  const simpleBlocked = useOtherDialogOpen(simpleDue) || liveCall;
  const teams = teamsAction({ team: config?.team, viewer, account, canAddCloud: Boolean(bridge) });
  const whatsNewTeam = organization === true || teams.kind === "start" ? null : teams;
  const whatsNewState = !whatsNewHere ? "none" : togetherSlide === null ? "loading" : whatsNewCarousel({
    plans: "none", team: whatsNewTeam, server: serverSetupHere(local && !remote), modelgo: false, addKey: false, together: togetherSlide,
  });
  const whatsNew = typeof whatsNewState === "object" ? whatsNewState : null;
  const whatsNewOwed = whatsNewState !== "none";
  const whatsNewBlocked = useOtherDialogOpen(whatsNewOwed, true) || liveCall;

  const trial = plan?.trial;
  const key = trial ? trialKey(trial) : null;
  const setupRecord = record && (intent.pending || intent.sent) ? { ...record, hintsSeen: [...record.hintsSeen, CLOUD_INTENT_GIVEN] } : record;
  const setupHere = ["waiting", "shown"].includes(cloudSetupStage({ viewer, connected, enginesKnown,
    engineReady: hasReadyEngine, onboarding: setupRecord, planned: Boolean(jobRoutine(routines, intent.sent)) }));
  const waits = useStoreSelector((s) =>
    cornerPopupWaits(s, updater, { quiet, idle: true, viewer, duringFirstChat: true })
    || Boolean(s.cloudAdd)
    || s.cloudHowTo
    || cloudSignInDue(viewer, s, engineReady)
  ) || setupHere;
  const kind = view ? cloudNoticeKind(view, account) : null;
  const afterWelcome = welcomeFinishedThisLaunch() || launchDialogShown() === "mausbot" || firstChat;
  const consentWaits = welcomeFinishedThisLaunch() || firstChat;
  const mausBotFirst = mausBot.due;
  const consentNow = consentWaits === true || consentFact === false ? false : consentWaits === null || mausBotFirst ? null : consentFact;
  // The Grok Bot popup: once for everyone who can add a bot, the one thing a first chat may be interrupted by. Nothing reads
  // this computer for it: GrokMoveDialog does that, once opened.
  const grokDue = !remote && viewer?.canSave !== false && !config?.team && brandStatus().source !== "file" && organization !== true && moving !== true
    && launchDialogShown() !== "mausbot" && !noticeSeen(record, GROK_MOVE_NOTICE) && !desktopState?.seen.includes(GROK_MOVE_NOTICE);
  const grokBlocked = useOtherDialogOpen(grokDue) || liveCall;
  const grokLanding = welcomeFinishedThisLaunch() && !grokLanded;
  useEffect(() => {
    if (!grokDue || !grokLanding || waits) return;
    const timer = setTimeout(() => setGrokLanded(true), FIRST_MESSAGES_MS);
    return () => clearTimeout(timer);
  }, [grokDue, grokLanding, waits]);
  const grokNow = !grokDue ? false
    : !viewer || (desktop && !desktopState) || organization === null || firstChat === null || mausBotFirst || moving === null || grokLanding || grokBlocked ? null : true;
  // What's new: once some bot has answered, the launch a new install's welcome finished in included. Never in the launch
  // MausBot's card took, over a first run's own screens or another dialog, during a live call or a move.
  const whatsNewNow = !whatsNewOwed || moving || firstChat === true || launchDialogShown() === "mausbot" ? false
    : whatsNewState === "loading" || !viewer || organization === null || (desktop && !desktopState) || firstChat === null || mausBotFirst || moving === null || whatsNewBlocked ? null : true;
  const remoteCards = useAnnouncementCards(!branded);
  const surface = announcementSurface(local, Boolean(config?.cloudHome || viewer?.cloudHome));
  const seenRecord: SeenRecord = { record, desktop: desktopState?.seen ?? [], team };
  const picked = remoteCards.length === 0 ? null : pickAnnouncement(remoteCards, {
    facts: { nowMs: now(), version: appVersion(), platform: announcementPlatform(globalThis.navigator?.userAgent), surface, plan: announcementPlan(surface, view, team),
      people: existing ? "existing" : "new", locale: activeLocale(), conditions: { no_api_key, one_bot_only, no_routine } },
    seen: seenRecord, branded, admin: viewer?.canSave !== false,
    sponsors: false,
  });
  const announcement = picked && picked !== "wait" ? picked : null;
  // Teams: once for whom What's new has nothing, ahead of every other notice, on every page but a branded build's or an
  // organization's desktop; never in the launch a welcome or MausBot's card took, before a first reply, over a first run's
  // own screens or another dialog, during a live call or a move.
  const teamsSeen = noticeSeen(record, TEAMS_NOTICE) || Boolean(desktopState?.seen.includes(TEAMS_NOTICE));
  const teamsHere = Boolean(desktopState?.cloud) && !branded && whatsNewTeam !== null && !teamsSeen && !whatsNewOwed;
  const teamsBlocked = useOtherDialogOpen(teamsHere, true) || liveCall;
  const teamsNow = !teamsHere || moving || afterWelcome === true ? false
    : organization === null || !viewer || (desktop && !desktopState) || afterWelcome === null || mausBotFirst || moving === null || teamsBlocked ? null : true;
  // New in Team mode: once per person on a Team Cloud, in a later launch than What's new; never in the launch a welcome or
  // MausBot's card took, over another dialog, during a live call or a move.
  const teamNewsHere = team && !branded && !noticeSeen(record, TEAM_NEWS_NOTICE) && !whatsNewOwed;
  const teamNewsBlocked = useOtherDialogOpen(teamNewsHere, true) || liveCall;
  const teamNewsNow = !teamNewsHere || moving || afterWelcome === true ? false
    : !viewer || afterWelcome === null || mausBotFirst || moving === null || teamNewsBlocked ? null : true;
  const teamAdmin = viewer?.teamRole === "owner" || viewer?.teamRole === "admin" || (viewer?.teamRole === undefined && viewer?.canSave === true);
  const announcementNow = !picked || moving || welcomeFinishedThisLaunch() || launchDialogShown() === "mausbot" ? false
    : picked === "wait" || !viewer || organization === null || moving === null || firstChat === null || mausBotFirst || liveCall || (desktop && !desktopState) ? null : true;
  const remembering = { desktop, liveIds: new Set(remoteCards.map(card => card.id)), save: (hintsSeen: string[]) => void api("/api/config", { method: "PUT", body: JSON.stringify({ onboarding: { hintsSeen } }) })
    .then(config => dispatch({ type: "configStatus", config })).catch(() => {}) };
  const retiredPhones = phonesToTell(linkPhones, record);
  const phoneNow = retiredPhones?.length === 0 ? false
    : retiredPhones === undefined || !viewer || mausBotFirst || liveCall ? null : true;
  const launch = launchNotice();
  // After a closed popup only the product-updates question and an announcement card may follow in this launch (nextNotice's
  // FOLLOWERS); nothing else does.
  const notice = waits ? null
    : firstChatQuietNow ? (grokNow === true && (launch === null || launch === GROK_MOVE_NOTICE) ? GROK_MOVE_NOTICE : null)
    : nextNotice({
    [TEAMS_NOTICE]: teamsNow,
    [TEAM_NEWS_NOTICE]: teamNewsNow,
    [GROK_MOVE_NOTICE]: grokNow,
    [PHONE_UPDATE_NOTICE]: phoneNow,
    [CLOUD_OFFER_NOTICE]: false,
    [PRODUCT_HUNT_NOTICE]: false,
    [CLOUD_INTRO]: false,
    [WHATS_NEW_NOTICE]: whatsNewNow,
    // Never in the launch whose welcome just finished, nor over MausBot's first-launch card.
    [SIMPLE_MODE_NOTICE]: !simpleDue || afterWelcome === true ? false : afterWelcome === null || mausBotFirst || simpleBlocked ? null : true,
    [UPDATES_CONSENT_NOTICE]: consentNow,
    [TWO_PLACES_NOTICE]: twoFact,
    [CLOUD_TRIAL_NOTICE]: planBridge && plan === null ? null : Boolean(key && (trialDue || trialOpen === key)),
    [CLOUD_NOTICE]: !view ? false : view.kind === "unknown" ? null
      : Boolean(kind && !noticeSeen(record, CLOUD_NOTICE_CARD[kind].dismissed)),
    [TOGETHER_NOTICE]: togetherFact,
    [ADPLUG_CARD_NOTICE]: false,
    [MODELGO_CARD_NOTICE]: false,
    [ANNOUNCEMENT_NOTICE]: announcementNow,
    [STAR_NOTICE]: false,
  }, id => id === TEAMS_NOTICE && teamsSeen, launch, closed);

  const shownKey = notice === CLOUD_TRIAL_NOTICE ? key : notice === ANNOUNCEMENT_NOTICE ? `${notice}:${announcement?.id}` : notice;
  useEffect(() => {
    if (!shownKey || !notice) return;
    markLaunchNotice(notice);
    // The popups and the question own this launch: MausBot's first-launch card waits for a later one.
    if (shownKey === TEAMS_NOTICE || shownKey === TEAM_NEWS_NOTICE || shownKey === GROK_MOVE_NOTICE || shownKey === SIMPLE_MODE_NOTICE || shownKey === WHATS_NEW_NOTICE || shownKey === UPDATES_CONSENT_NOTICE) markLaunchDialog("notices");
    if (notice === CLOUD_TRIAL_NOTICE && trialOpen !== shownKey) {
      setTrialOpen(shownKey);
      void planBridge?.noticeSeen?.().catch(() => {});
    } else if (shownKey === SIMPLE_MODE_NOTICE && !simpleShown) {
      setSimpleShown(true);
      if (SIMPLE_ONLY || advancedBack) reportNewLook("shown", advancedBack);
      else reportSimpleModePrompt("shown");
    } else if (notice === ANNOUNCEMENT_NOTICE && announcement && announcementShown !== announcement.id) {
      setAnnouncementShown(announcement.id);
      markLaunchAnnouncement(announcement.id);
      reportAnnouncement(announcement, "shown");
    } else if (shownKey === TOGETHER_NOTICE) {
      setTogetherOpen(true);
    } else if (shownKey === GROK_MOVE_NOTICE && !grokShown) {
      setGrokShown(true);
      reportGrokMovePopup("shown");
    }
  }, [shownKey]);

  const save = (id: string) => {
    const patch = dismissNotice(record, id);
    if (patch) void api("/api/config", { method: "PUT", body: JSON.stringify(patch) })
      .then(config => dispatch({ type: "configStatus", config })).catch(() => {});
  };
  const close = () => { setClosed(true); setTrialOpen(null); setFailed(false); };
  if (grokOpen) return <GrokMoveDialog onClose={() => setGrokOpen(false)} />;
  if (!notice) return null;

  if (notice === GROK_MOVE_NOTICE) {
    const done = (action: GrokMovePopupAction) => {
      reportGrokMovePopup(action); close(); save(GROK_MOVE_NOTICE);
      void desktop?.seen(GROK_MOVE_NOTICE).catch(() => {});
      if (action === "start") setGrokOpen(true);
    };
    return <GrokMovePopup onDone={done} />;
  }

  const writer = { team, desktop, saved: (config: ConfigStatus) => dispatch({ type: "configStatus", config }) };
  if (notice === TEAM_NEWS_NOTICE) {
    const done = () => { close(); rememberNoticeSeen(TEAM_NEWS_NOTICE, record, writer); };
    return <TeamNewsPopup slides={teamNewsSlides(teamAdmin)} onDone={done} />;
  }
  if (notice === TEAMS_NOTICE) {
    const done = () => { close(); rememberNoticeSeen(TEAMS_NOTICE, record, writer); };
    return <TeamsPopup action={teams} onStep={step => reportTeams(step, teams)} onDone={done} onStart={() => dispatch({ type: "openCloudAdd", source: WHATS_NEW_SOURCES.team })} />;
  }

  if (notice === PHONE_UPDATE_NOTICE && retiredPhones?.length) {
    const done = () => { close(); const patch = dismissNotices(record, retiredPhones.map(phone => phoneUpdateHint(phone.id)));
      if (patch) void api("/api/config", { method: "PUT", body: JSON.stringify(patch) }).then(config => dispatch({ type: "configStatus", config })).catch(() => {}); };
    return <PhoneUpdateCard phones={retiredPhones} onOpen={() => { done(); dispatch(phonePairingSettingsAction()); }} onDismiss={done} />;
  }

  if (notice === TOGETHER_NOTICE) return <TogetherNotice onClose={() => { setTogetherOpen(false); close(); }} />;

  if (notice === SIMPLE_MODE_NOTICE) {
    return SIMPLE_ONLY || advancedBack ? <NewLookNotice onClose={close} back={advancedBack} /> : <SimpleModePrompt onClose={close} serverLanguage={config?.language} />;
  }

  if (notice === WHATS_NEW_NOTICE && whatsNew) {
    const report = (action: WhatsNewAction, slide: WhatsNewSlide) => {
      // Shown here, the notice of the bots together is done: kept in this carousel, and never in the corner after.
      if (action === "seen" && slide === "together" && !togetherSlideKept) { setTogetherSlideKept(true); void togetherSlideShown(); }
      reportWhatsNew(action, slide, whatsNew);
    };
    const done = () => { close(); rememberNoticeSeen(WHATS_NEW_NOTICE, record, writer, [...WHATS_NEW_COVERS]); };
    return <WhatsNewPopup view={whatsNew} report={report} onDone={done} onBuy={slide => dispatch({ type: "openCloudAdd", source: WHATS_NEW_SOURCES[slide] })}
      onSetUpServer={() => { askServerSetup(); dispatch({ type: "toggleAppSettings", open: true, section: "devices" }); }}
      onAddKey={() => dispatch(openKeySettings("modelgo"))} />;
  }

  if (notice === UPDATES_CONSENT_NOTICE && consent.state) {
    const done = () => { setConsentDone(true); close(); };
    return <UpdatesConsentDialog signedIn={consent.state.signedIn}
      onYes={async email => { await consent.choose("opted_in", email); done(); }}
      onNo={() => { done(); void consent.choose("declined").catch(() => {}); }} />;
  }
  if (notice === CLOUD_TRIAL_NOTICE && trial) {
    const shown = cloudTrialView(trial, plan?.credit);
    const act = () => { setFailed(false); void planBridge?.manage().then(close, () => setFailed(true)); };
    return <CloudTrialNoticeCard view={shown} failed={failed} onAction={act} onClose={close} />;
  }
  if (notice === CLOUD_NOTICE && kind && bridge) {
    const act = () => {
      if (busy) return;
      setFailed(false); setBusy(true);
      void cloudNoticeStep(kind, bridge).then(next => setAccount(next), () => setFailed(true)).finally(() => setBusy(false));
    };
    return <CloudNoticeCard kind={kind} busy={busy} failed={failed} onAction={act} onNotNow={() => { close(); save(CLOUD_NOTICE_CARD[kind].dismissed); }} />;
  }
  if (notice === TWO_PLACES_NOTICE && two.suggest) {
    const { key, kind } = two.suggest;
    return <TwoPlacesCard key={key} suggest={two.suggest}
      onBring={() => { track("two_places_card", { action: "bring", kind }); return two.accept(key).then(close); }}
      onDismiss={() => { track("two_places_card", { action: "not_now", kind }); two.dismiss(key); close(); }} />;
  }
  if (notice === ANNOUNCEMENT_NOTICE && announcement) {
    const done = (action: "primary" | "secondary" | "close") => {
      reportAnnouncement(announcement, action); close(); rememberCardSeen(seenRecord, announcement.id, remembering);
    };
    return <AnnouncementCard key={announcement.id} card={announcement} onDone={done} open={place => dispatch(announcementPlaceAction(place))} />;
  }
  return null;
}
