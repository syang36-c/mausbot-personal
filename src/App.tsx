import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Loader2, Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { CLOUD_LINK_SETTINGS, openBot, StoreProvider } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { nextShortcutBot, shortcutBots, shownBotIds } from "@/lib/sidebar-shortcut-order";
import { useShowThreads } from "@/lib/thread-preferences";
import {
  loadThreadsPaneCollapsed, loadThreadsPaneWidth, saveSidebarWidth, saveThreadsPaneCollapsed, THREADS_PANE_COLLAPSED_KEY,
  useSidebarDensity, SIDEBAR_MIN_WIDTH, THREADS_PANE_MAX, THREADS_PANE_MIN, THREADS_PANE_WIDTH_KEY,
} from "@/lib/sidebar-preferences";
import { BotThreadsPane } from "@/components/BotThreadsPane";
import { ADVANCED_CHAT_MIN_WIDTH, measureSidebarRoom } from "@/components/computer-panel-resize";
import { SIDEBAR_DEFAULT_WIDTH } from "@/components/SidebarResizeHandle";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { shortcutLabel } from "@/components/ShortcutHint";
import { useWelcomeViewer } from "@/components/onboarding/welcome-viewer";
import { PageViewerContext } from "@/lib/cloud-sign-in";
import { ComposerDiscardProvider } from "@/components/ComposerFailedSends";
import {
  LazyAppNotices, LazyConversationShareDialogs, LazyFirstConversationTour, LazyGuidedTour,
  LazyMausBotWelcome, LazyPublishTemplateHost, LazyWelcomeGate,
} from "@/components/lazy-overlays";
import { NewBotNameHost } from "@/components/NewBotName";
import { CloudTimeZoneSync } from "@/components/CloudTimeZone";
import { cloudSignInDue, noEnginesDue, reducedMotion, spotlightsQuiet, workedEarlier, type WelcomeViewer } from "@/lib/onboarding";
import { LiveCallHost } from "@/components/LiveCallHost";
import { ThreadRefsProvider } from "@/components/ThreadRefs";
import { useAppLoadSignal } from "@/lib/app-load";
import { cloudAccountBridge } from "@/lib/cloud-add-web";
import { parseComputerHelp } from "@/lib/computer-control";
import { viewerClosedRelease } from "@/components/computer-takeover";
import { Sidebar } from "@/components/Sidebar";
import { ExternalAgentCenterView } from "@/components/ExternalAgentCenterView";
import { AgentAtelierPage } from "@/components/herdr/AgentAtelierPage";
import { UniversalFilePreviewHost } from "@/components/herdr/UniversalFilePreview";
import { clearWorkspaceSelection, closeAgentAtelier, useAgentAtelierOpen, useSelectedExternalAgentId, useSelectedWorkspaceSpaceId, agentMark, useExternalAgentsStore } from "@/lib/external-agents-store";
import { ChatView } from "@/components/ChatView";
import { HandoffExchangeHost } from "@/components/HandoffExchange";
import { useRoomFeed } from "@/components/room-feed/use-room-feed";
import { useFeedThreadFull } from "@/components/room-feed/feed-fit";
import { PHONE_LAYOUT, SIDEBAR_AND_BOT_PANEL_FIT, SIDEBAR_AND_NARROW_PANEL_FIT, SIDEBAR_AND_PANEL_FIT, SIDEBAR_INLINE, TWO_SIDE_PANELS_FIT, useMediaQuery } from "@/lib/use-media-query";
import { anySidePanel, botPanelFloats, panelsMovingSidebar, sidebarFoldsForPanel, type OpenSidePanels } from "@/lib/sidebar-fold";
import { preloadConnectedApps } from "@/lib/connected-apps";
import {
  ActivityPanel, AnnouncementsPage, BotSettingsDialog, CloudAddDialog, ComputerPanel, FilesView, InboxPanel, InspectorPanel, KbPage, KeyboardShortcutsModal, LocalVmWorkspace,
  PluginsPanel, preloadScreens, PublishedAppsPage, RemoteAgentSettingsPanel, SkillBurgersPage, SkillsFinderPage, RemoteDesktopPanel, RoomPanel, SettingsModal, TeamFilesPage, TeamMapPage, TodosPage, TriggersPage,
} from "@/components/lazy-screens";
import {
  CloudEngineSignIn, CloudIntent, CloudWelcome, ForkPanel, GroupView, MemberApps, NoEngines, RoomFeedView, TeamWelcome, WebPanelPage,
} from "@/components/lazy-views";
import { useAdvancedMode } from "@/lib/interface-mode";
import { closeRoomPanel, useRoomPanelShown } from "@/lib/room-panel";
import { closeAppPreview, useAppPreview } from "@/lib/app-preview";
import { closeFilePreview, previewHoldsChatSide, useFilePreview } from "@/lib/file-preview";
import { WorkspaceBackupRecovery } from "@/components/WorkspaceBackupRecovery";
import { NotificationRail, NotificationsPanel } from "@/components/NotificationsPanel";
import { useNotificationFeed } from "@/lib/notification-preferences";
import { UpdateBanner } from "@/components/UpdateBanner"; import { SidebarlessNotice } from "@/components/todos/TodoNotice";
import { CliLoginCard } from "@/components/CliLoginCard";
import { ExtensionLoginCard } from "@/components/ExtensionLoginCard";
import { AppGrantNotice } from "@/components/AppGrantPrompt";
import { BotLimitPopup } from "@/components/BotLimitPopup";
import { CloudAsleepStrip } from "@/components/CloudAsleepStrip";
import { LiveConnectionStrip } from "@/components/LiveConnectionStrip";
import { CloudSendStrip } from "@/components/CloudSendStrip";
import { HomeLine } from "@/components/HomeLine";
import { threadReadOnly, useConversationSide } from "@/components/TeamSideSwitch";
import { useTeamChats } from "@/state/team-chats";
import { needsYouVersion, useTeamPeopleLoader } from "@/state/team-people";
import { newChatBot } from "@/state/new-chat";
import { useTeamPresence } from "@/state/team-presence";
import { useCardsBridge } from "@/state/cards"; import { closeInbox, inboxVersion, useInboxLoader, useInboxPanel, useInboxReady, useInboxView } from "@/state/inbox";
import { PlacesRail } from "@/components/PlacesRail";
import { RailFootRelay } from "@/components/RailFoot";
import { NewLocalFromMenu } from "@/components/PlaceAddSheet";
import { CloudHowTo } from "@/components/CloudHowTo";
import { DesktopCapabilitiesProvider, useCaptionChrome, useDesktopCapabilities, WindowDragStrip, windowFramed } from "@/components/DesktopCapabilities";
import { WindowCaptionButtons } from "@/components/WindowCaptionButtons";
import { WindowFrameBar } from "@/components/WindowFrameBar";
import { EdgePull } from "@/components/EdgePull";
import { cn } from "@/lib/cn";
import { cloudIntentDue, cloudIntentShown, useCloudIntent } from "@/lib/cloud-intent";
import { CloudSetup } from "@/components/CloudSetup";
import { invitedToTeam, teamWelcomeDue, useTeamWelcomeRecord } from "@/lib/team-welcome";
import { WelcomeKeeper } from "@/components/cloud-welcome/WelcomeKeeper";
import { cloudFirstRun, cloudWelcomeVisible, useCloudWelcome } from "@/lib/cloud-welcome";
import { engineReady } from "@/components/EngineLibrary";
import { CommandPalette } from "@/components/CommandPalette";
import { ReminderPopup as TodoReminderPopup } from "@/components/todos/ReminderPopup";
import { ProjectSessionDialogHost } from "@/components/herdr/NewProjectSessionDialog";
import { t } from "@/lib/i18n";
import { botCycleStep, isFocusComposerShortcut, isMacPlatform, isThreadsPaneToggle, navigationBlocked, shouldOpenKeyboardShortcuts } from "@/lib/keyboard-shortcuts";
import { isStartFreshShortcut, startFreshRefusal } from "@/lib/start-fresh";
import { useThreadCycleKeys } from "@/components/thread-cycle";
import { usePanelKeys } from "@/hooks/use-panel-keys";
import { effectiveLanguage, useLanguageChoice, usePageLanguage } from "@/lib/language-preference";
import { showBrowserUnread } from "@/lib/bot-unread";
import { botMark, roomMark } from "@/lib/sidebar-attention";
import { reportsLeft, useSharedTodos } from "@/lib/todos";
import { forYouCount } from "@/components/inbox/inbox-view";
import { phonePairingSettingsAction, takePhonePairingRequest } from "@/lib/phone-pairing"; import { useConnectLink } from "@/lib/use-connect-link";
import { isSettingsPage } from "@/components/settings/settings-pages";
import { useBotListDrawer } from "@/hooks/use-bot-list-drawer";
import { useSwitchHold } from "@/hooks/use-switch-hold";
import { usePrefetchedSwitch, useReadAhead } from "@/state/use-thread-prefetch";
import { usePhoneBack } from "@/hooks/use-phone-back";
import { useRememberedSidePanel } from "@/hooks/use-remembered-side-panel";
import { closeSidePanels } from "@/lib/page-open";
import { phoneBackStep, phoneBackSteps } from "@/lib/phone-back";
import { useDesktopNotificationOpens, useExternalChatLinks } from "@/hooks/use-external-chat-links"; import { useNewBotFromOtherPlace } from "@/lib/places-together"; import { isPlaceId } from "@/lib/place-chat"; import { PlaceChatKeeper } from "@/components/PlacedBotMenu"; import { PlacedBotPanel } from "@/components/PlacedBotPanel";
import { useReadShownChatOnFocus } from "@/hooks/use-read-shown-chat";
import { usePresence } from "@/hooks/use-presence"; import { useFeature } from "@/lib/use-feature";
import { ChatNotice } from "@/components/ChatErrorBanner";
import { loadingLine } from "@/lib/app-loading";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { useAiSwitchKeeper } from "@/lib/ai-switch";
import { useSessionEnded } from "@/lib/session-ended";
import { PairPage } from "./pair/PairPage";
import { AppPreviewPanel } from "@/components/published-apps/AppPreviewPanel";
import { FilePreviewPanel } from "@/components/FilePreviewPanel"; import { CardPanel } from "@/components/cards/CardPanel";
import { refreshPublishedApps } from "@/lib/own-published-apps";
import { serverFetch } from "@/lib/relay-server";
import { replaceUrl } from "@/lib/replace-url";
import { api } from "@/state/api";

function sidebarFocusTarget(botId: string) {
  const root = document.querySelector<HTMLElement>("[data-sidebar-root]");
  return root?.querySelector<HTMLElement>(`[data-sidebar-bot-row="${CSS.escape(botId)}"]:not([hidden] *)`) ?? root;
}

function cycleChatFocus(reverse: boolean, botId: string, folderId?: string) {
  const pane = document.querySelector<HTMLElement>("[data-bot-threads-pane]:not([hidden])");
  const current = pane?.querySelector<HTMLElement>("[data-sidebar-thread-row][aria-current=page]")
    ?? (folderId ? pane?.querySelector<HTMLElement>(`[data-sidebar-folder-label="${CSS.escape(folderId)}"]:not([disabled])`) : null)
    ?? pane?.querySelector<HTMLElement>("[data-sidebar-thread-row], [data-sidebar-helper-threads] > button")
    ?? pane?.querySelector<HTMLElement>("button:not([disabled])");
  const composer = document.querySelector<HTMLElement>("[data-bot-chat-area] [data-tour=composer] textarea:not([disabled])");
  const chat = composer ?? document.querySelector<HTMLElement>("[data-bot-chat-area] [data-chathead-row] button:not([disabled])");
  const rail = sidebarFocusTarget(botId);
  const targets = [chat, rail, current].filter((node): node is HTMLElement => Boolean(node));
  const focused = document.activeElement;
  const from = focused?.closest("[data-sidebar-root]") ? rail : pane?.contains(focused) ? current : chat;
  const index = from ? targets.indexOf(from) : 0;
  const next = targets[(index + (reverse ? -1 : 1) + targets.length) % targets.length];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function Shell({ viewer }: { viewer: WelcomeViewer | null }) {
  const store = useStoreRef();
  const dispatch = store.dispatch;
  const {
    config, bots, groups, notifications, forkPanel, hydrated, connected, cloudAdd, botCreationPending, liveStage,
    activeView, selectedId, newChat, pluginsOpen, settingsOpen, notificationsOpen,
    computerOpen, inspectorOpen, activityOpen, routinesFocus, instances,
    shortcutsOpen, webPanelId, appSettingsOpen, notice, skillsFocusBotId,
  } = useStoreSelector((s) => ({
    config: s.config,
    bots: s.bots,
    botCreationPending: s.botCreationPending,
    groups: s.groups,
    notifications: s.notifications,
    forkPanel: s.forkPanel,
    hydrated: s.hydrated,
    connected: s.connected,
    liveStage: s.liveStage,
    cloudAdd: s.cloudAdd,
    activeView: s.activeView,
    skillsFocusBotId: s.skillsFocusBotId,
    selectedId: s.selectedId,
    newChat: s.newChat,
    pluginsOpen: s.pluginsOpen,
    settingsOpen: s.settingsOpen,
    notificationsOpen: s.notificationsOpen,
    computerOpen: s.computerOpen,
    inspectorOpen: s.inspectorOpen,
    activityOpen: s.activityOpen,
    routinesFocus: s.routinesFocus,
    instances: s.instances,
    shortcutsOpen: s.shortcutsOpen,
    webPanelId: s.webPanelId,
    appSettingsOpen: s.appSettingsOpen,
    notice: s.notice,
  }), sameFields);
  useTeamChats(config);
  const needsYou = needsYouVersion(bots, groups, notifications);
  useTeamPeopleLoader(config, needsYou);
  useInboxLoader(`${inboxVersion(bots) ?? ""}|${needsYou}`);
  useEffect(() => { refreshPublishedApps(); }, []);
  const inboxReady = useInboxReady();
  const inboxPanel = useInboxPanel(); useCardsBridge();
  const inboxShown = inboxPanel.open && inboxReady;
  // A Switch AI pick lands once its stopped turn's chat is idle, wherever the person is by then.
  useAiSwitchKeeper({ bots, dispatch });
  const showThreads = useShowThreads();
  const { capabilities } = useDesktopCapabilities();
  const captionChrome = useCaptionChrome();
  const inboxView = useInboxView(), { todos } = useSharedTodos(), { agents: externalAgents } = useExternalAgentsStore();
  // What needs the person, wherever it is: the window's own mark on the taskbar.
  const needsCount =
    Math.max(forYouCount(inboxView),
      bots.filter((bot) => !bot.hidden && !isPlaceId(bot.id) && botMark(bot) === "needs").length + groups.filter((group) => roomMark(group, bots) === "needs").length)
    + reportsLeft(todos) + externalAgents.filter((agent) => agentMark(agent) === "needs").length;
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const twoSidePanelsFit = useMediaQuery(TWO_SIDE_PANELS_FIT, true);
  const sidebarAndPanelFit = useMediaQuery(SIDEBAR_AND_PANEL_FIT, true);
  const sidebarAndNarrowPanelFit = useMediaQuery(SIDEBAR_AND_NARROW_PANEL_FIT, true);
  const sidebarAndBotPanelFit = useMediaQuery(SIDEBAR_AND_BOT_PANEL_FIT, true);
  const sidebarInline = useMediaQuery(SIDEBAR_INLINE, false);
  useEffect(() => {
    if (!sidebarInline && forkPanel) dispatch({ type: "closeForkPanel" });
  }, [sidebarInline, forkPanel, dispatch]);
  useEffect(() => {
    if (!window.ogb?.environments) return;
    const open = (computerId?: string | null) => {
      if (computerId) {
        const target = new URL(window.location.href);
        target.searchParams.set("share-computer", computerId);
        replaceUrl(`${target.pathname}${target.search}${target.hash}`);
      }
      dispatch({ type: "toggleAppSettings", open: true, section: "desktopWorkspaces" });
    };
    const url = new URL(window.location.href);
    const requestedSettings = url.searchParams.get("desktop-settings");
    const cloud = ["cloud", "cloud-settings", "cloud-add", "cloud-add-howto"].includes(requestedSettings ?? "");
    if (requestedSettings === "workspaces" || (requestedSettings === "organization" && window.ogb.organization && !remoteClient) ||
      (cloud && window.ogb.cloudAccount && !remoteClient)) {
      url.searchParams.delete("desktop-settings");
      replaceUrl(`${url.pathname}${url.search}${url.hash}`);
      if (requestedSettings === "organization") dispatch({ type: "toggleAppSettings", open: true, section: "organization" });
      else if (requestedSettings === "cloud") dispatch(CLOUD_LINK_SETTINGS);
      else if (requestedSettings === "cloud-settings") dispatch({ type: "toggleAppSettings", open: true, section: "cloudAccount" });
      else if (requestedSettings === "cloud-add" || requestedSettings === "cloud-add-howto") dispatch({ type: "openCloudAdd", source: requestedSettings === "cloud-add" ? "app_menu" : "app_howto" });
      else open();
    }
    return window.ogb.environments.onOpenSettings?.(open);
  }, [dispatch]);
  useEffect(() => {
    const rest = takePhonePairingRequest(window.location.href);
    if (rest === null) return;
    replaceUrl(rest);
    dispatch(phonePairingSettingsAction());
  }, [dispatch]);
  useConnectLink(dispatch, Boolean(config?.team));
  useExternalChatLinks({ hydrated, read: store.state }, dispatch);
  useDesktopNotificationOpens({ hydrated, read: store.state }, dispatch);
  useNewBotFromOtherPlace(hydrated === true, useCallback(() => dispatch({ type: "newBot" }), [dispatch]));
  usePresence({ hydrated, language: config?.language, read: store.state }, dispatch);
  useTeamPresence({ activeView, selectedId, bots, groups, newChat });
  usePageLanguage(effectiveLanguage(useLanguageChoice(), config?.language), true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Stays mounted once opened: a Cloud bought in it can arrive after the sheet is closed.
  const cloudAddOpened = useRef(false);
  cloudAddOpened.current ||= Boolean(cloudAdd && cloudAccountBridge());
  // Without the desktop's Cloud sign-in there is nowhere to add a Cloud: the request ends here.
  useLayoutEffect(() => {
    if (cloudAdd && !cloudAccountBridge()) dispatch({ type: "closeCloudAdd" });
  }, [cloudAdd]);
  const [localVmWorkspaceBotId, setLocalVmWorkspaceBotId] = useState<string | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const previousViewRef = useRef(activeView);
  const freshPending = useRef(new Set<string>());
  const calendarOriginRef = useRef<"chat" | "team-map" | "web-panel">("chat");
  const loading = loadingLine({ connected, hydrated: hydrated === true, developer: import.meta.env.DEV });
  const rawExternalAgentId = useSelectedExternalAgentId(), rawWorkspaceSpaceId = useSelectedWorkspaceSpaceId(), rawAtelierOpen = useAgentAtelierOpen();
  const hydratedNow = hydrated === true;
  const prevNavRef = useRef({ hydrated: hydratedNow, selectedId, activeView: activeView, newChat: newChat, inboxShown });
  useEffect(() => {
    const prev = prevNavRef.current;
    const botSwitched = prev.hydrated && hydratedNow && prev.selectedId !== selectedId;
    if (botSwitched || activeView !== "chat" || (prev.newChat !== newChat && newChat !== null) || (!prev.inboxShown && inboxShown)) {
      clearWorkspaceSelection();
    }
    prevNavRef.current = { hydrated: hydratedNow, selectedId, activeView: activeView, newChat: newChat, inboxShown };
  }, [hydratedNow, selectedId, activeView, newChat, inboxShown]);
  const selectedExternalAgentId = activeView === "chat" && !inboxShown ? rawExternalAgentId : null;
  const selectedWorkspaceSpaceId = activeView === "chat" && !inboxShown ? rawWorkspaceSpaceId : null;
  const atelierShown = activeView === "chat" && !inboxShown && rawAtelierOpen;
  const hasExternalStage = Boolean(selectedWorkspaceSpaceId || selectedExternalAgentId);
  const externalStageKey = selectedWorkspaceSpaceId ? `space:${selectedWorkspaceSpaceId}` : `ext:${selectedExternalAgentId}`;
  const group = hasExternalStage || atelierShown ? undefined : groups.find((g) => g.id === selectedId);
  const advanced = useAdvancedMode(), phoneLayout = useMediaQuery(PHONE_LAYOUT, false);
  const desktopAdvanced = advanced && !phoneLayout;
  const ownerOrAdmin = useOwnerOrAdmin();
  const fallbackBot = desktopAdvanced ? bots.find((candidate) => !candidate.hidden) : bots[0];
  const bot = group || hasExternalStage || atelierShown || !fallbackBot ? undefined : (bots.find((b) => b.id === selectedId) ?? fallbackBot);
  const chatBot = useMemo(() => bot && newChatBot(bot, newChat), [bot, newChat]);
  const chatSide = useConversationSide(chatBot, chatBot?.switchingTo);
  // A switch to a conversation still being read keeps the chat on screen until it lands (hooks/use-switch-hold).
  const opening = desktopAdvanced && Boolean(chatBot?.awaitingThreadSnapshot || (chatBot?.switchingTo !== undefined && chatBot.switchingTo !== chatBot.threadId));
  const drawnChat = usePrefetchedSwitch(chatBot, desktopAdvanced);
  useReadAhead(store.state);
  const shownChat = useSwitchHold(activeView === "chat" ? drawnChat : undefined, (id) => bots.find((held) => held.id === id), desktopAdvanced) ?? drawnChat;
  const openingPhase = !opening ? undefined : shownChat === drawnChat ? "target" : "holding";
  const { open: drawerOpen, show: openDrawer, hide: hideDrawer, leave: leaveDrawer, noteAction: noteDrawerAction, back: drawerBack, backSteps: drawerBackSteps } = useBotListDrawer({ selectedId: hasExternalStage ? externalStageKey : selectedId, botThread: (selectedWorkspaceSpaceId ?? selectedExternalAgentId) ?? chatBot?.threadId, groupThread: group?.threadId,
    view: activeView, pluginsOpen, settingsOpen });
  const closeDrawer = useCallback(() => { hideDrawer(); menuButtonRef.current?.focus(); }, [hideDrawer]);
  const notificationFeed = useNotificationFeed() && !remoteClient;
  const skillBurger = useFeature("skillBurger"), roomFeed = useRoomFeed(group);
  // A thread opened from a room's feed sits beside it while both fit, and takes the feed's place when they don't.
  const feedThreadFull = useFeedThreadFull(group && roomFeed && sidebarInline && forkPanel?.kind === "group" && forkPanel.ownerId === group.id ? forkPanel.threadId : null);
  const roomPanelOpen = useRoomPanelShown({ group, state: { selectedId, activeView, settingsOpen }, simple: !advanced && !remoteClient });
  const appPreview = useAppPreview();
  const filePreview = useFilePreview();
  const previewBeside = previewHoldsChatSide(activeView, appPreview, filePreview);
  useRememberedSidePanel({ activeView, computerOpen, inspectorOpen, appSettingsOpen, previewBeside }, dispatch, { enabled: sidebarInline, inspector: !remoteClient });
  const sidePanels: OpenSidePanels = {
    simple: !advanced, remoteClient, bot: Boolean(bot) && settingsOpen, room: roomPanelOpen, inbox: inboxShown, inboxWide: inboxPanel.wide === true,
    notifications: notificationFeed && notificationsOpen,
    wide: (Boolean(bot) && (computerOpen || inspectorOpen || activityOpen)) || Boolean(forkPanel) || previewBeside,
  };
  const panelOpen = anySidePanel(sidePanels);
  // On a phone, back closes the open list or side panel, and from a chat picked in the list goes back to the list.
  const calendarFocus = activeView === "routines" && routinesFocus.view === "calendar";
  const immersiveStage = calendarFocus || atelierShown;
  const preview = activeView === "chat" && (appPreview !== null || filePreview !== null);
  const backPlace = { calendar: calendarFocus, drawerOpen, panelOpen, preview, appsPage: pluginsOpen, drawerSteps: drawerBackSteps };
  usePhoneBack(phoneLayout, phoneBackSteps(backPlace) + (atelierShown ? 1 : 0), () => {
    if (atelierShown) { closeAgentAtelier(); return; }
    const step = phoneBackStep(backPlace);
    if (step === "calendar") return dispatch({ type: "showRoutines", view: "list", botId: routinesFocus.botId });
    if (step === "apps-page") dispatch({ type: "togglePlugins", open: false });
    if (step !== "panels") return drawerBack();
    closeSidePanels(dispatch);
    dispatch({ type: "toggleNotifications", open: false });
    dispatch({ type: "closeForkPanel" });
    closeRoomPanel();
    closeInbox();
    closeAppPreview();
    closeFilePreview();
  });
  const [panePositions] = useState(() => new Map<string, { top: number; nonce: number }>());
  const [paneCollapsed, setPaneCollapsed] = useState(loadThreadsPaneCollapsed);
  const [paneWidth, setPaneWidth] = useState(loadThreadsPaneWidth);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key === THREADS_PANE_COLLAPSED_KEY) setPaneCollapsed(loadThreadsPaneCollapsed());
      if (event.key === null || event.key === THREADS_PANE_WIDTH_KEY) setPaneWidth(loadThreadsPaneWidth());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const paneBot = drawnChat?.awaitingThreadSnapshot ? chatBot : drawnChat ?? bot;
  const advancedChat = advanced && sidebarInline && !phoneLayout && activeView === "chat" && paneBot && !isPlaceId(paneBot.id);
  const paneHost = advancedChat && showThreads;
  const extraActivity = Boolean(advancedChat && !remoteClient && activityOpen && forkPanel);
  const extraNotifications = Boolean(advancedChat && sidePanels.notifications && sidePanels.wide);
  const secondaryWidth = (extraActivity ? 400 : 0) + (extraNotifications ? 300 : 0);
  const sidebarBesidePanel = anySidePanel(panelsMovingSidebar(sidePanels)) && !sidebarAndPanelFit;
  const sidebarCap = computerOpen || inspectorOpen || sidebarBesidePanel ? SIDEBAR_DEFAULT_WIDTH : Infinity;
  const railOnly = useSidebarDensity() === "icons" || !sidebarAndPanelFit;
  const [floatSecondary, setFloatSecondary] = useState(false);
  const [maxPaneWidth, setMaxPaneWidth] = useState(0);
  const [area, setChatArea] = useState<HTMLDivElement | null>(null);
  const [sidebarRoom, setSidebarRoom] = useState<ReturnType<typeof measureSidebarRoom>>();
  const measureSecondary = useEffectEvent((room: typeof sidebarRoom, available: number) => {
    const remaining = room?.resizable
      ? room.widthLimit - (railOnly ? 80 : Math.min(sidebarCap, room.target))
      : available;
    setFloatSecondary(secondaryWidth > 0 && remaining < (floatSecondary ? secondaryWidth : 0));
  });
  useLayoutEffect(() => {
    const sidebar = area?.closest('[data-look="app"]')?.querySelector<HTMLElement>("[data-sidebar]");
    if (!area || !sidebar) return;
    const measure = (width: number) => {
      const room = measureSidebarRoom(area, sidebar, width);
      setSidebarRoom(previous => previous && room && sameFields(previous, room) ? previous : room);
      const available = Math.floor(width) - ADVANCED_CHAT_MIN_WIDTH;
      measureSecondary(room, available);
      setMaxPaneWidth(available < THREADS_PANE_MIN ? 0 : Math.min(THREADS_PANE_MAX, available));
    };
    measure(area.getBoundingClientRect().width);
    const observer = new ResizeObserver(entries => measure(entries.find(entry => entry.target === area)?.contentRect.width ?? area.getBoundingClientRect().width));
    observer.observe(area);
    observer.observe(sidebar);
    return () => { observer.disconnect(); setMaxPaneWidth(0); setSidebarRoom(undefined); };
  }, [area, secondaryWidth]);
  const collapseSidebar = Boolean(sidebarRoom && sidebarRoom.widthLimit < SIDEBAR_MIN_WIDTH) ||
    sidebarFoldsForPanel(sidePanels, { wide: sidebarAndPanelFit, narrow: sidebarAndNarrowPanelFit }, paneHost && !paneCollapsed && sidebarRoom ? {
      room: sidebarRoom.besidePanel, paneWidth,
      sidebarWidth: Math.min(sidebarCap, sidebarRoom.target),
    } : undefined);
  const paneAvailable = paneHost && maxPaneWidth >= paneWidth;
  const threadsPane = !paneAvailable ? "unavailable" : paneCollapsed ? "collapsed" : "open";
  const paneVisible = threadsPane === "open";
  const toggleRef = useRef<HTMLButtonElement>(null);
  const paneFocused = useRef(false);
  const manualToggle = useRef<"focus" | "keep" | null>(null);
  const toggleThreadsPane = useCallback((fromButton: boolean) => {
    manualToggle.current = fromButton || paneFocused.current ? "focus" : "keep";
    setPaneCollapsed(!paneCollapsed);
    saveThreadsPaneCollapsed(!paneCollapsed);
  }, [paneCollapsed]);
  useLayoutEffect(() => {
    const toggle = toggleRef.current;
    const manual = manualToggle.current;
    manualToggle.current = null;
    if (paneFocused.current && !manual && paneBot) {
      paneFocused.current = false;
      (toggle ?? sidebarFocusTarget(paneBot.id))?.focus({ preventScroll: true });
    }
    if (!manual || !toggle) return;
    if (manual === "focus") toggle.focus({ preventScroll: true });
    if (reducedMotion()) return;
    if (paneVisible) {
      const offset = getComputedStyle(toggle).direction === "rtl" ? 6 : -6;
      document.querySelector("[data-bot-threads-scroll]")?.animate?.(
        [{ opacity: 0, transform: `translateX(${offset}px)` }, { opacity: 1, transform: "translateX(0)" }], { duration: 140, easing: "ease-out" });
    } else toggle.querySelector("svg")?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
  }, [threadsPane, paneBot?.id]);
  const ToggleIcon = paneVisible ? PanelLeftClose : PanelLeftOpen;
  const toggleLabel = t(paneVisible ? "task.hideThreadsPane" : "task.showThreadsPane");
  const threadsPaneToggle = paneAvailable && <button ref={toggleRef} type="button" data-threads-pane-toggle=""
    aria-label={toggleLabel} aria-expanded={paneVisible} aria-controls="bot-threads-pane"
    aria-keyshortcuts={isMacPlatform() ? "Meta+Shift+\\" : "Control+Shift+\\"}
    title={`${toggleLabel} (${shortcutLabel("toggle-threads-pane")})`} onClick={() => toggleThreadsPane(true)}
    className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS, !paneVisible && "-ms-3")}>
    <ToggleIcon size={16} aria-hidden className="rtl:rotate-180" />
  </button>;
  const notificationTray = notificationFeed && !calendarFocus;

  // Only engines truly absent, never status checks that could not finish on a busy machine (onboarding.ts).
  const noEngines = noEnginesDue({ connected, instances });
  const cloudSignIn = cloudSignInDue(viewer, { connected, instances }, (instance) => engineReady(instance) || instance.snapshot.busy === true || (workedEarlier(instance) && instance.snapshot.authenticated !== false));
  const cloudIntent = useCloudIntent();
  const cloudAsk = cloudIntentShown(cloudIntentDue({
    viewer, connected, enginesKnown: instances.length > 0,
    onboarding: config?.onboarding, reopened: false,
  }), cloudIntent);
  const cloudJobWaiting = Boolean(viewer?.cloudHome && viewer.canSave && cloudIntent.pending);
  const welcome = useCloudWelcome();
  const welcomeOnScreen = cloudWelcomeVisible({ viewer, connected, enginesKnown: instances.length > 0, onboarding: config?.onboarding }, welcome)
    && activeView === "chat" && !(!remoteClient && localVmWorkspaceBotId);
  const firstRun = cloudFirstRun({ welcome: welcomeOnScreen, intent: cloudAsk, signIn: cloudSignIn || cloudJobWaiting });
  const team = config?.team ?? null;
  const invited = invitedToTeam(viewer);
  const teamWelcomeRecord = useTeamWelcomeRecord(team && invited ? team.id : null);
  const teamWelcomeOn = teamWelcomeDue({ team, invited, record: teamWelcomeRecord }) && activeView === "chat";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutsOpen || navigationBlocked(e)) return;
      if (paneAvailable && toggleRef.current && isThreadsPaneToggle(e)) {
        e.preventDefault();
        if (!e.repeat) toggleThreadsPane(false);
        return;
      }
      if (paneHost && e.key === "F6" && !e.metaKey && !e.ctrlKey && !e.altKey && document.querySelector("[data-bot-threads-pane]")) {
        e.preventDefault();
        cycleChatFocus(e.shiftKey, paneBot.id, paneBot.tasks?.find(task => task.threadId === paneBot.threadId)?.projectId);
        return;
      }
      if (shouldOpenKeyboardShortcuts(e)) {
        e.preventDefault();
        dispatch({ type: "toggleShortcuts", open: true });
        return;
      }
      if (isFocusComposerShortcut(e)) {
        // Only when there is a composer to go to: anywhere else the key stays the browser's.
        const composer = document.querySelector<HTMLTextAreaElement>('[data-tour="composer"] textarea:not([disabled])');
        if (composer) { e.preventDefault(); requestAnimationFrame(() => composer.focus()); }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const visibleBots = shortcutBots(bots.filter((b) => !b.hidden), shownBotIds(document.querySelector("[data-sidebar-root]")));
      const step = e.shiftKey && !e.altKey && e.metaKey !== e.ctrlKey ? botCycleStep(e) : null;
      const newThreadKey = e.key.toLowerCase() === "t" && !e.shiftKey && !e.altKey;
      if (isStartFreshShortcut(e)) {
        const selected = bots.find((candidate) => candidate.id === selectedId && !candidate.hidden);
        if (
          !e.repeat && selected && chatBot && activeView === "chat"
          && !threadReadOnly(selected, chatSide) && !chatBot.switchingTo && startFreshRefusal(chatBot) === null
          && !freshPending.current.has(selected.id)
        ) {
          e.preventDefault();
          freshPending.current.add(selected.id);
          void api(`/api/bots/${selected.id}/start-fresh`, {
            method: "POST",
            body: JSON.stringify({ threadId: chatBot.threadId }),
          })
            .catch((cause: unknown) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }))
            .finally(() => freshPending.current.delete(selected.id));
        }
        return;
      }
      if ((e.key.toLowerCase() === "n" || newThreadKey) && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey || newThreadKey) {
          const selected = bots.find((candidate) => candidate.id === selectedId && !candidate.hidden);
          if (!e.repeat && selected && !threadReadOnly(selected, chatSide)) dispatch({ type: "newTask", botId: selected.id });
        } else {
          dispatch({ type: "newBot" });
        }
      } else if (!e.altKey && !e.shiftKey && e.metaKey !== e.ctrlKey && /^[1-9]$/.test(e.key)) {
        const target = visibleBots[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          clearWorkspaceSelection(); openBot(dispatch, target, showThreads);
        }
      } else if (step !== null) {
        const next = nextShortcutBot(visibleBots, selectedId, step);
        if (next) {
          e.preventDefault();
          clearWorkspaceSelection(); openBot(dispatch, next, showThreads);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bots, selectedId, activeView, shortcutsOpen, chatBot, chatSide, showThreads, dispatch, paneHost, paneBot, paneAvailable, toggleThreadsPane]);

  useThreadCycleKeys();
  usePanelKeys({ notifications: notificationTray, uncover: drawerOpen ? closeDrawer : hideDrawer });
  useReadShownChatOnFocus(appSettingsOpen);
  useEffect(() => {
    if (window.ogb?.setUnreadCount) window.ogb.setUnreadCount(needsCount);
    else showBrowserUnread(needsCount);
  }, [needsCount]);

  useEffect(() => {
    if (!connected) return;
    void preloadConnectedApps(false, true).catch(() => {}); // a background read: a reconnect is nobody using a Cloud home
  }, [connected]);

  useEffect(() => preloadScreens(), []);

  useEffect(() => {
    if (activeView === "routines" && previousViewRef.current !== "routines") {
      calendarOriginRef.current = previousViewRef.current === "team-map" || previousViewRef.current === "web-panel" ? previousViewRef.current : "chat";
    }
    previousViewRef.current = activeView;
  }, [activeView]);

  useEffect(() => {
    if (
      localVmWorkspaceBotId &&
      (activeView !== "chat" || selectedId !== localVmWorkspaceBotId)
    ) {
      setLocalVmWorkspaceBotId(null);
    }
  }, [localVmWorkspaceBotId, activeView, selectedId]);

  const openLocalVmWorkspace = (botId: string) => {
    dispatch({ type: "toggleComputer", open: false });
    setLocalVmWorkspaceBotId(botId);
  };

  const openComputerFromWorkspace = (botId: string) => {
    setLocalVmWorkspaceBotId(null);
    dispatch({ type: "select", id: botId });
    dispatch({ type: "toggleComputer", open: true });
  };

  const closeCalendar = useCallback(() => {
    if (calendarOriginRef.current === "team-map") {
      dispatch({ type: "showTeamMap" });
      return;
    }
    if (calendarOriginRef.current === "web-panel" && webPanelId) {
      dispatch({ type: "showWebPanel", id: webPanelId });
      return;
    }
    dispatch({ type: "select", id: selectedId });
  }, [dispatch, selectedId, webPanelId]);
  const openCalendarRoom = useCallback((id: string) => {
    dispatch({ type: "select", id });
  }, [dispatch]);

  const nativeViewOverlayOpen =
    drawerOpen ||
    paletteOpen ||
    settingsOpen ||
    computerOpen ||
    inspectorOpen ||
    activityOpen ||
    appSettingsOpen ||
    pluginsOpen;

  useEffect(() => {
    return window.ogb?.onOpenAppSettings?.(section => dispatch(section === "phone" ? phonePairingSettingsAction() : (section === "cloud-add" || section === "cloud-add-howto") && window.ogb?.cloudAccount && !remoteClient
      ? { type: "openCloudAdd", source: section === "cloud-add" ? "app_menu" : "app_howto" }
      : section === "cloud" && window.ogb?.cloudAccount && !remoteClient
        ? CLOUD_LINK_SETTINGS
        : section === "cloud-settings" && (window.ogb?.cloudAccount || window.ogb?.cloudPlan) && !remoteClient
          ? { type: "toggleAppSettings", open: true, section: "cloudAccount" }
          : { type: "toggleAppSettings", open: true, ...((section === "organization" && window.ogb?.organization && !remoteClient) || isSettingsPage(section) ? { section } : {}) }));
  }, [dispatch]);

  useEffect(() => {
    return window.ogb?.desktopViewer?.onState((viewer) => {
      if (viewer.open || !viewer.contextId) return;
      const botId = viewer.contextId, release = viewerClosedRelease(botId);
      if (release) void serverFetch(`/api/bots/${botId}/computer/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(release),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((snap) => {
          if (snap) dispatch({ type: "computerControl", botId, held: snap.held === true, helpReason: snap.helpReason ?? null, help: parseComputerHelp(snap.help) });
        })
        .catch(() => {});
      void serverFetch(`/api/bots/${botId}/computer/viewer-close`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }).catch(() => {});
    });
  }, [dispatch]);

  const framed = windowFramed(capabilities);
  const memberApps = Boolean(team) && viewer?.canSave === false;
  // The sidebar is on screen, so its update button is too. In Simple that button is the one; the top bar leaves its own out.
  const sidebarShown = !immersiveStage && (sidebarInline || drawerOpen);
  const strips = <>
    <UpdateBanner sidebarIndicator={framed || sidebarShown} />{immersiveStage && <SidebarlessNotice />}
    <CloudAsleepStrip />
    <LiveConnectionStrip stage={desktopAdvanced ? liveStage : undefined} desktopAdvanced={desktopAdvanced} connected={connected} hydrated={hydrated === true} />
    <CloudSendStrip cloudHome={config?.cloudHome === true} />
    <HomeLine />
    {!atelierShown && <LazyAppNotices quiet={paletteOpen || drawerOpen || Boolean(localVmWorkspaceBotId)} viewer={viewer} />}
    {!atelierShown && <CliLoginCard />}
    {!atelierShown && <ExtensionLoginCard />}
  </>;
  return (
    <div data-look="app" className={cn("flex h-full flex-col", framed && "bg-frame")} onClickCapture={drawerOpen ? noteDrawerAction : undefined} onKeyDownCapture={drawerOpen ? noteDrawerAction : undefined}>
      <WindowFrameBar notifications={notificationTray} sidebarUpdate={!advanced && sidebarShown} />
      <BotLimitPopup />
      <LazyConversationShareDialogs />
      <LazyPublishTemplateHost />
      {!framed && strips}
      <div className="relative flex min-h-0 flex-1 overflow-x-clip">
      {!immersiveStage && !hasExternalStage && <button
        type="button"
        ref={menuButtonRef}
        aria-label={t("app.openBotList")}
        aria-expanded={drawerOpen}
        onClick={openDrawer}
        className="absolute left-3 top-3 z-30 rounded-md p-1.5 text-ink-secondary hover:bg-raised hover:text-ink max-md:flex max-md:size-9 max-md:items-center max-md:justify-center max-md:rounded-full max-md:border max-md:border-hairline max-md:bg-card max-md:p-0 max-md:text-ink md:hidden"
      >
        <Menu size={18} className="max-md:hidden" />
        <ChevronLeft size={20} aria-hidden="true" className="hidden max-md:block" />
      </button>}
      {drawerOpen && !immersiveStage && (
        <div
          aria-hidden
          onMouseDown={(e) => e.target === e.currentTarget && hideDrawer()}
          className="absolute inset-0 z-30 bg-black/50 md:hidden"
        />
      )}
      {!immersiveStage && <PlacesRail />}
      <RailFootRelay />
      <NewLocalFromMenu />
      {/* A framed window: the sidebar sits on the frame with the top bar and the rail, one field in one colour, and the
          chat or page sits in a rounded card beside it. The sidebar and the frame share a colour, so a card around the
          sidebar too would round corners nobody can see. The card runs to the window's right and bottom edges. */}
      {!immersiveStage && <Sidebar
        collapseToIcons={collapseSidebar}
        widthLimit={sidebarRoom?.widthLimit}
        threadsPane={threadsPane}
        besidePanel={sidebarBesidePanel}
        open={drawerOpen}
        onClose={closeDrawer}
        onOpened={phoneLayout ? leaveDrawer : undefined}
      />}
      <div data-window-card={framed ? "" : undefined} data-chat-card={framed && !advanced ? "" : undefined}
        data-threads-pane={paneHost ? threadsPane : undefined}
        data-look={framed ? "window" : undefined} className={framed ? cn("relative flex min-w-0 flex-1 flex-col overflow-hidden bg-app", paneVisible ? "rounded-tr-[12px]" : "rounded-t-[12px] rounded-bl-[12px]") : "contents"}>
      {framed && strips}
      <div className={framed ? "relative flex min-h-0 flex-1 overflow-x-clip" : "contents"}>
      {activeView === "todos" ? (
        <TodosPage />
      ) : activeView === "team-map" ? (
        <TeamMapPage />
      ) : activeView === "files" ? (
        <FilesView />
      ) : activeView === "web-panel" ? (
        <WebPanelPage />
      ) : activeView === "skill-burgers" && skillBurger ? (
        <SkillBurgersPage />
      ) : activeView === "skills" ? (
        <SkillsFinderPage initialBotId={skillsFocusBotId} />
      ) : activeView === "published-apps" ? (
        <PublishedAppsPage />
      ) : activeView === "announcements" ? (
        <AnnouncementsPage />
      ) : activeView === "kb" ? (
        <KbPage />
      ) : activeView === "team-files" && config?.team ? (
        <TeamFilesPage />
      ) : activeView === "routines" ? (
        <TriggersPage onBack={closeCalendar} onOpenRoom={openCalendarRoom} />
      ) : !remoteClient && localVmWorkspaceBotId ? (
        <LocalVmWorkspace
          primaryBotId={localVmWorkspaceBotId}
          overlayOpen={nativeViewOverlayOpen}
          onClose={() => setLocalVmWorkspaceBotId(null)}
          onOpenComputer={openComputerFromWorkspace}
        />
      ) : atelierShown ? (
        <AgentAtelierPage onClose={closeAgentAtelier} />
      ) : teamWelcomeOn && team ? (
        <TeamWelcome team={team} invitedBy={teamWelcomeRecord?.invitedBy ?? null} />
      ) : firstRun === "welcome" ? (
        <CloudWelcome />
      ) : firstRun === "intent" ? (
        <CloudIntent />
      ) : firstRun === "sign-in" ? (
        <CloudEngineSignIn />
      ) : hasExternalStage ? (
        <ExternalAgentCenterView key={externalStageKey} spaceId={selectedWorkspaceSpaceId} agentId={selectedExternalAgentId} onOpenDrawer={openDrawer} />
      ) : group && roomFeed ? (
        feedThreadFull ? <ForkPanel full /> : <RoomFeedView key={group.id} group={group} />
      ) : group ? (
        <GroupView key={group.id} group={group} />
      ) : bot ? (
        <div ref={advancedChat ? setChatArea : undefined} className="flex min-w-0 flex-1" data-bot-chat-area={advancedChat ? "advanced" : ""}
          onFocusCapture={event => { paneFocused.current = Boolean(event.target.closest("[data-bot-threads-pane], [data-threads-pane-toggle]")); }}
          onBlurCapture={() => { paneFocused.current = false; }}>
          {paneHost && <BotThreadsPane key={paneBot.id} bot={paneBot} hidden={!paneVisible} threadsPaneToggle={paneVisible && threadsPaneToggle}
            positions={panePositions} width={paneWidth} maxWidth={maxPaneWidth} onWidthChange={width => { setPaneWidth(width); saveSidebarWidth(width, undefined, THREADS_PANE_WIDTH_KEY); }} />}
          <HandoffExchangeHost bot={shownChat ?? bot}><ChatView bot={shownChat ?? bot} opening={openingPhase} threadsPaneToggle={!paneVisible && threadsPaneToggle}
            panelBeside={advancedChat ? panelOpen : undefined} /></HandoffExchangeHost>
        </div>
      ) : noEngines ? (
        <NoEngines />
      ) : (
        <main data-app-loading={loading.text} className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-app text-ink-secondary">
          <WindowDragStrip />
          <div className="w-full max-w-md"><ChatNotice notice={notice} /></div>
          {loading.busy && <Loader2 size={20} className="animate-spin" />}
          <div className="text-[14px]">{t(loading.text)}</div>
          {desktopAdvanced && !loading.busy && (ownerOrAdmin || config?.team) && (
            <button type="button" className="ui-button ui-button-primary" disabled={botCreationPending} onClick={() => dispatch({ type: "newBot" })}>
              {t("app.loading.createFirstBot")}
            </button>
          )}
          {loading.command && (
            <div className="text-[12px]">
            {t("app.loading.startServer")} <code className="rounded bg-raised px-1.5 py-0.5">pnpm dev:server</code>
            </div>
          )}
        </main>
      )}
      {/* Sibling panels need distinct keys: two keyed `bot.id` collide in React's keyed reconciliation. */}
      <PlaceChatKeeper />{(settingsOpen || computerOpen) && bot && isPlaceId(bot.id) && <PlacedBotPanel key={`placed:${bot.id}`} bot={bot}
        overlay={(notificationFeed && notificationsOpen && !twoSidePanelsFit) || botPanelFloats(sidePanels, sidebarAndBotPanelFit)} />}{settingsOpen && bot && !isPlaceId(bot.id) && (
        remoteClient
          ? <RemoteAgentSettingsPanel bot={bot} overlay={computerOpen && !twoSidePanelsFit} />
          : <BotSettingsDialog key="settings" bot={bot} overlay={((inspectorOpen || computerOpen || (notificationFeed && notificationsOpen)) && !twoSidePanelsFit) || botPanelFloats(sidePanels, sidebarAndBotPanelFit)} />
      )}
      {computerOpen && bot && !isPlaceId(bot.id) && (
        remoteClient ? (
          <RemoteDesktopPanel key={`computer:${bot.id}`} bot={bot} />
        ) : (
          <ComputerPanel
            key={`computer:${bot.id}`}
            bot={bot}
            onOpenVmWorkspace={openLocalVmWorkspace}
          />
        )
      )}
      <AppPreviewPanel />
      <FilePreviewPanel threadId={group?.threadId ?? bot?.threadId} />
      {forkPanel && sidebarInline && !feedThreadFull && <ForkPanel />}
      {!forkPanel && roomPanelOpen && group && (
        <RoomPanel key={`room:${group.id}`} group={group} overlay={notificationFeed && notificationsOpen && !twoSidePanelsFit} />
      )}
      {!remoteClient && !forkPanel && inspectorOpen && bot && !isPlaceId(bot.id) && <InspectorPanel key={bot.threadId} bot={bot} />}
      {!remoteClient && activityOpen && bot && !isPlaceId(bot.id) && <ActivityPanel key={`activity:${bot.id}`} bot={bot} overlay={extraActivity && floatSecondary} />}
      {inboxShown && <InboxPanel overlay={sidePanels.wide && !twoSidePanelsFit} />}
      <CardPanel />
      {notificationTray && <NotificationsPanel overlay={extraNotifications && floatSecondary} />}
      {notificationTray && !framed && !immersiveStage && <NotificationRail />}
      </div>
      </div>
      {appSettingsOpen && <SettingsModal />}
      <ProjectSessionDialogHost onOpened={phoneLayout ? leaveDrawer : undefined} />
      {cloudAddOpened.current && <CloudAddDialog />}
      <CloudHowTo />
      <CloudSetup viewer={viewer} welcomeShown={welcomeOnScreen} />
      <WelcomeKeeper viewer={viewer} />
      {pluginsOpen && (memberApps ? <MemberApps /> : <PluginsPanel />)}
      <AppGrantNotice />
      {shortcutsOpen && (
        <KeyboardShortcutsModal
          open={shortcutsOpen}
          onClose={() => dispatch({ type: "toggleShortcuts", open: false })}
        />
      )}
      {/* After the modals: same z-50 tier, so DOM order keeps the palette on top. */}
      <CommandPalette onOpenChange={setPaletteOpen} />
      <TodoReminderPopup />
      {/* Blink resolves -webkit-app-region in DOM order, so this no-drag twin after the headers cuts the drawer button back out. */}
      {!immersiveStage && <span
        aria-hidden
        data-drawer-button-no-drag
        style={captionChrome.noDragStyle}
        className="pointer-events-none absolute left-3 top-3 size-[30px] md:hidden"
      />}
      </div>
      {/* After the headers, which drag the window: an edge over one has to take the cursor (no-drag, resolved in DOM order). */}
      {!advanced && !phoneLayout && <EdgePull top={false} botPanel={settingsOpen && Boolean(bot) && !remoteClient}
        canOpenBotPanel={activeView === "chat" && !hasExternalStage && Boolean(bot) && !remoteClient && !isPlaceId(bot?.id ?? "")} captionRoom={captionChrome.windowsCaption ? 140 : 0} />}
      {/* Last child on purpose: Blink resolves -webkit-app-region in DOM order, so no-drag buttons must follow every drag region. */}
      <WindowCaptionButtons
        visible={capabilities.windowChrome === "win-caption" && Boolean(window.ogb?.windowControls)}
      />
    </div>
  );
}

function AppLoadSignal() {
  useAppLoadSignal();
  return null;
}

function Application() {
  const viewer = useWelcomeViewer();
  const atelierOpen = useAgentAtelierOpen();
  return (
    <DesktopCapabilitiesProvider>
      <StoreProvider>
        <AppLoadSignal />
        <ThreadRefsProvider>
          <ComposerDiscardProvider>
            <PageViewerContext value={viewer}><Shell viewer={viewer} /></PageViewerContext>
          </ComposerDiscardProvider>
        </ThreadRefsProvider>
        {!atelierOpen && <LazyWelcomeGate viewer={viewer} />}
        {!atelierOpen && <LazyMausBotWelcome viewer={viewer} />}
        <NewBotNameHost />
        <CloudTimeZoneSync viewer={viewer} />
        {!atelierOpen && <LazyGuidedTour />}
        <LiveCallHost />
        <UniversalFilePreviewHost />
        {!atelierOpen && <LazyFirstConversationTour quiet={spotlightsQuiet(viewer)} />}
      </StoreProvider>
    </DesktopCapabilitiesProvider>
  );
}

export default function App() {
  const ended = useSessionEnded();
  if (ended) return <PairPage initialCode={null} reason={t("pair.sessionEnded")} />;
  return <WorkspaceBackupRecovery><Application /></WorkspaceBackupRecovery>;
}
