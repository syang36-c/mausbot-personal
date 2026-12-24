import type { DataSheet, DataTable } from "../../shared/data-surface";
import type { DepartmentMetaSnapshot } from "../../shared/departments";
import type { RuntimeEvent } from "../../shared/runtime-events";
import type { LiveCallState, SteerQueueReason } from "../../shared/wire";
import type { BotUpdatePatch } from "./bot-patch-queue";
import type { ConfigStatus } from "./config-status";
import type { ForkPanelAction } from "./fork-panel";
import type { NewChatAction } from "./new-chat";
import type { NotificationFeedAction } from "./notification-feed";
import type { AppSettingsSection, AppState, Bot, BotAnnouncement, BotProject, BotSettingsSection, ComputerControlState, Group, GroupDefaultResponder, InstanceInfo, Message, ModelSelection, ProjectUpdatePatch, SignInTarget, SwitchTarget, Task, TaskUpdatePatch } from "./store";
import type { SkillDecisions } from "@/lib/card-answer";
import type { ChatAlone } from "@/lib/chat-alone";
import type { ClaudeSignInWay } from "@/lib/claude-sign-in";
import type { ComputerStart } from "@/lib/computer-start";
import type { Routine, RoutineInput, RoutineRun, RoutineRunLimits, RoutineRunStatusFilter } from "@/lib/routines";
import type { WebhookAttempt, WebhookIngressStatus, WebhookTrigger } from "@/lib/webhooks";

export type Action =
  | {
      type: "hydrate";
      bots: Bot[];
      groups: Group[];
      sections?: string[]; departmentMeta?: DepartmentMetaSnapshot;
      computerControl: Record<string, ComputerControlState>;
      botQueuedMessages?: AppState["pendingQueued"];
      preserveNavigation?: boolean;
      navigationSince?: AppState["transcriptGeneration"];
      taskIdsAtStart?: ReadonlySet<string>;
      resumeId?: string;
    }
  | { type: "botQueues"; queues: AppState["pendingQueued"] }
  | { type: "sections"; sections: string[] } | { type: "sectionsOrdered"; sections: string[] } | { type: "departmentMeta"; departmentMeta: DepartmentMetaSnapshot }
  | { type: "botsOrdered"; botIds: string[] } | { type: "groupsOrdered"; groupIds: string[] }
  | { type: "sectionDeleted"; section: string; sections: string[] }
  | { type: "showRoutines"; section?: "schedule" | "logs"; view?: "calendar" | "list"; botId?: string; routineId?: string; runStatus?: RoutineRunStatusFilter }
  | { type: "showTeamMap" } | { type: "showPublishedApps" } | { type: "showSkillBurgers" } | { type: "showTeamFiles" } | { type: "showAnnouncements" } | { type: "showSkills"; botId?: string } | { type: "showKb"; path?: string } | { type: "showTodos"; todoId?: string; add?: true } | { type: "showWebPanel"; id: string }
  | { type: "showFiles"; suggest?: string[] }
  | { type: "showChat" }
  | { type: "peripheralSnapshot"; snapshot: Action; updates: readonly Action[] }
  | { type: "routinesHydrated"; routines: Routine[]; runs: RoutineRun[]; since?: number; runLimits?: RoutineRunLimits }
  | { type: "routinesLoadFailed" } | { type: "routineRunsLoaded"; runs: RoutineRun[] }
  | { type: "routinePatched"; routine: Routine }
  | { type: "routineDeleted"; routineId: string }
  | { type: "routineRunPatched"; run: RoutineRun }
  | NotificationFeedAction
  | { type: "toggleNotifications"; open?: boolean }
  | { type: "toggleNotificationsPinned"; pinned?: boolean }
  | { type: "webhooksHydrated"; webhooks: WebhookTrigger[]; attempts: WebhookAttempt[]; ingress: WebhookIngressStatus }
  | { type: "webhookPatched"; webhook: WebhookTrigger }
  | { type: "webhookAttempted"; attempt: WebhookAttempt }
  | { type: "webhookDeleted"; webhookId: string }
  | { type: "createRoutine"; input: RoutineInput }
  | { type: "updateRoutine"; routineId: string; patch: Partial<RoutineInput> }
  | { type: "deleteRoutine"; routineId: string }
  | { type: "runRoutine"; routineId: string; onStarted?: (run: RoutineRun) => void; onError?: (error: unknown) => void; onSettled?: () => void }
  | { type: "cancelRoutineRun"; runId: string }
  | { type: "markRoutineRunSeen"; runId: string }
  | { type: "groupPatched"; group: Partial<Group> & { id: string }; /** A live frame naming a thread another device opened: this window stays on its own. */ foreign?: true }
  | {
      type: "groupSnapshot";
      group: Partial<Group> & { id: string };
      since: AppState["transcriptGeneration"];
      heldAtStart: readonly Message[];
    }
  | { type: "groupDeleted"; groupId: string }
  | { type: "createGroup"; memberIds: string[]; name?: string; section?: string; setup?: { bulletin: string; defaultResponder: GroupDefaultResponder } }
  | {
      type: "sendGroup";
      groupId: string;
      text: string;
      sendId?: string;
      replyToId?: string;
      threadId?: string;
      mode?: "chat" | "goal"; mentions?: string[]; pointed?: import("../../shared/app-frame/point").PointedElement[];
      followUp?: import("../../shared/follow-up").FollowUp;
      /** The send failed; `reason` is set when the caller is the one to say why. */
      onError?: (reason?: string) => void;
      /** The server answered or refused it, or its copy arrived: nothing is left to retry. */
      onSettled?: () => void;
    }
  | {
      type: "patchGroup";
      groupId: string;
      patch: Partial<Pick<Group, "name" | "bulletin" | "description" | "memberIds" | "defaultResponder" | "turnsPerMember" | "pinnedMessageId" | "section">>;
    }
  | { type: "deleteGroup"; groupId: string }
  | { type: "newGroupTask"; groupId: string }
  | ForkPanelAction | NewChatAction
  | { type: "switchGroupTask"; groupId: string; threadId: string }
  | { type: "renameGroupTask"; groupId: string; threadId: string; title: string }
  | { type: "pinGroupTask"; groupId: string; threadId: string; pinned: boolean }
  | { type: "archiveGroupTask"; groupId: string; threadId: string; archivedAt: number | null }
  | { type: "setConversationTurnLimit"; groupId: string; threadId: string; minutes: number | null; dm: boolean }
  | { type: "deleteGroupTask"; groupId: string; threadId: string }
  | { type: "interruptGroup"; groupId: string; threadId?: string; onError?: () => void }
  | { type: "setGroupHold"; groupId: string; botId: string; held: boolean }
  | { type: "instances"; instances: InstanceInfo[]; claudeSignIn?: ClaudeSignInWay }
  | { type: "configStatus"; config: ConfigStatus }
  | { type: "liveCall"; call: LiveCallState | null }
  /** Applied only if no live.call frame landed and no later lookup answered while it was out. */
  | { type: "liveCallLookup"; call: LiveCallState | null; since: number; seq: number }
  | { type: "profileSaved"; profile: Partial<NonNullable<ConfigStatus["profile"]>> }
  | { type: "select"; id: string; keepPanel?: boolean }
  | {
      type: "send";
      botId: string;
      text: string;
      sendId?: string;
      replyToId?: string;
      threadId?: string;
      dataContext?: import("../../shared/data-context").DataContext; pointed?: Array<import("../../shared/file-comment").PointedItem | import("../../shared/browser-pick").BrowserPick | import("../../shared/screen-pick").ScreenPick | import("../../shared/demonstration").DemonstrationPick>; openPage?: import("../lib/open-page").OpenPage; mode?: "chat" | "goal";
      followUp?: import("../../shared/follow-up").FollowUp; mentions?: string[]; apps?: string[]; /** The send failed; `reason` is set when the caller is the one to say why. */ onError?: (reason?: string) => void; /** The server answered or refused it, or its copy arrived: nothing is left to retry. */ onSettled?: () => void;
    }
  | { type: "pendingQueued"; threadId: string; queueId: string; text: string; reason?: SteerQueueReason }
  | { type: "consumePendingQueued"; threadId: string; queueId: string }
  | { type: "cancelQueued"; botId: string; queueId: string; threadId?: string; onCancelled?: () => void; onError?: () => void }
  | { type: "steerQueued"; botId: string; queueId: string; threadId?: string; onError?: () => void; onSettled?: () => void }
  | { type: "cancelGroupQueued"; groupId: string; threadId: string; queueId: string; onCancelled?: () => void; onError?: () => void }
  | { type: "editGroupQueued"; groupId: string; threadId: string; queueId: string; text: string; onError?: () => void }
  | { type: "groupQueuedEdited"; threadId: string; queueId: string; text: string }
  | { type: "steerGroupQueued"; groupId: string; queueId: string; threadId?: string; quiet?: boolean; onError?: () => void; onSettled?: () => void }
  | { type: "editMessage"; botId: string; messageId: string; text: string; threadId?: string; sendId?: string; onError?: () => void; /** Redo this step: its files go back first (server/routes/put-back-files.ts). */ redoTurnId?: string }
  | { type: "switchBranch"; botId: string; messageId: string; threadId?: string }
  | { type: "threadActive"; threadId: string; activeLeafId: string }
  | { type: "loadOlderMessages"; threadId: string } | { type: "trimHeldMessages"; threadId: string; keepFromId?: string }
  | { type: "olderMessages"; failed?: true; threadId: string; generation: number; before?: string; messages: Message[]; hasMore: boolean }
  | ({ type: "answerCard"; botId: string; messageId: string; answer: string; threadId?: string; groupId?: string } & SkillDecisions)
  | { type: "answerCardFailed"; botId: string; messageId: string; answer: string; threadId?: string; groupId?: string }
  | { type: "dismissCard"; botId: string; messageId: string; threadId?: string; groupId?: string }
  | { type: "approvalGrantSaved"; botId: string; key: string }
  | ({
      type: "decideRequest";
      threadId: string;
      requestId: string;
      behavior: "allow" | "deny" | "answer";
      message?: string;
      reviewedSha256?: string;
      alwaysAllow?: { botId: string; key: string };
      always?: boolean;
      rememberCommand?: boolean;
      onDecisionFailure?: (message: string, grantSaved: boolean) => void;
      onError?: (message: string) => void;
    } & SkillDecisions)
  | { type: "newTask"; botId: string; projectId?: string; cwd?: string; onCreated?: () => void; onError?: (message: string) => void; blankChat?: number }
  | ({ type: "switchTask"; signal?: AbortSignal } & SwitchTarget)
  | ({ type: "switchTaskFailed"; current?: boolean; message?: string } & SwitchTarget)
  | { type: "taskSwitched"; bot: Bot; taskAtStart?: Task }
  | { type: "renameTask"; botId: string; threadId: string; title: string }
  | { type: "regenerateTaskTitle"; botId: string; threadId: string; onSettled?: (ok: boolean) => void }
  | { type: "deleteTask"; botId: string; threadId: string }
  | { type: "newBot"; section?: string; preserveSelection?: boolean; onCreated?: (bot: Bot) => void; onError?: (message: string) => void }
  | { type: "botCreationPending"; on: boolean }
  | { type: "updateTask"; botId: string; threadId: string; patch: TaskUpdatePatch; onSettled?: (ok: boolean) => void }
  | { type: "refreshTaskPermissions"; botId: string; threadId: string; acknowledgeLocalAuto?: boolean }
  | { type: "followBotModel"; botId: string; onSettled?: (result: { busy: number }) => void }
  | { type: "createProject"; botId: string; name: string; emoji?: string | null; onCreated?: (project: BotProject) => void; onError?: (message: string) => void }
  | { type: "updateProject"; botId: string; projectId: string; patch: ProjectUpdatePatch; onSaved?: () => void; onError?: (message: string) => void }
  | { type: "deleteProject"; botId: string; projectId: string; onDeleted?: () => void; onError?: (message: string) => void }
  | { type: "reorderProjects"; botId: string; projectIds: string[]; onSaved?: () => void; onError?: (message: string) => void }
  | { type: "botAdded"; bot: Bot; preserveSelection?: boolean }
  | { type: "deleteBot"; botId: string }
  | { type: "botDeletionPending"; botId: string; on: boolean }
  | { type: "duplicateBot"; botId: string }
  | { type: "markUnread"; botId: string }
  | { type: "botPatched"; bot: BotAnnouncement; tasksPartial?: true }
  | { type: "messageAdded"; threadId: string; message: Message }
  | { type: "messagePatched"; threadId: string; message: Message }
  | { type: "optimisticMessageRemoved"; threadId: string; sendId: string; restoreLeafId?: string | null }
  | { type: "computerStart"; botId: string; start: ComputerStart | null }
  | ({ type: "computerControl"; botId: string } & ComputerControlState)
  | { type: "dataSheet"; sheet: DataSheet; tables?: DataTable[] }
  | { type: "dataView"; view: AppState["dataView"] }
  | { type: "loadDataSheet"; botId: string; onError?: (message: string) => void }
  | { type: "modelVariantRuntime"; event: RuntimeEvent }
  | { type: "setModel"; botId: string; selection: ModelSelection; threadId?: string; updateBotDefault?: boolean; resetApprovalToAsk?: boolean; orChatAlone?: ChatAlone }
  | { type: "interrupt"; botId: string; threadId?: string; onError?: () => void }
  | { type: "connected"; value: boolean; stage?: AppState["liveStage"] }
  | { type: "progressStale" }
  | { type: "notificationsLoadFailed" } | { type: "retryNotifications" }
  | { type: "error"; message: string | null }
  | { type: "notice"; notice: AppState["notice"] }
  | { type: "revealThread"; threadId: string }
  | { type: "toggleSettings"; open?: boolean; section?: BotSettingsSection; botId?: string }
  | { type: "togglePlugins"; open?: boolean; surface?: "apps" | "mcp" }
  | { type: "toggleComputer"; open?: boolean; botId?: string }
  | { type: "openDataResult"; botId: string; cardId: string }
  | { type: "dataResultFocusConsumed"; requestId: number }
  | ({ type: "openSignIn"; botId: string; threadId: string } & SignInTarget)
  | { type: "signInFocusConsumed"; requestId: number }
  | { type: "toggleInspector"; open?: boolean }
  | { type: "toggleActivity"; open?: boolean }
  | { type: "focusMessage"; threadId: string; messageId: string; matchText?: string }
  | { type: "focusMessageConsumed"; nonce: number }
  | { type: "unreadDividerDone"; threadId: string }
  | { type: "toggleAppSettings"; open?: boolean; section?: AppSettingsSection; cloudLink?: boolean; phonePairing?: boolean }
  | { type: "toggleShortcuts"; open?: boolean }
  | { type: "openCloudAdd"; source: import("@/lib/cloud-plan").CloudSource; signIn?: true }
  | { type: "closeCloudAdd" }
  | { type: "cloudHowTo"; open: boolean }
  | { type: "toggleWelcome"; open?: boolean }
  | { type: "toggleTour"; open?: boolean }
  | {
      type: "updateBot";
      botId: string;
      patch: BotUpdatePatch;
    };
