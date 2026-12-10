import { createContext, useContext, useMemo, type ComponentType, type ReactNode } from 'react';
import type { DecisionId, HostId, JsonValue } from '@shared/common';
import {
  ChangesPanelPlaceholder,
  ComposerPlaceholder,
  DecisionBarPlaceholder,
  DecisionCardPlaceholder,
  FileLinkPlaceholder,
  FilePanelPlaceholder,
  FilesPanelPlaceholder,
  MarkdownPlaceholder,
  PlanPanelPlaceholder,
  ProfilesSettingsPlaceholder,
  SchedulesPlaceholder,
  SearchDialogPlaceholder,
  SettingsPagePlaceholder,
  SubagentPanelPlaceholder,
  TaskStripPlaceholder,
  TasksPanelPlaceholder,
  TerminalPanelPlaceholder,
  ToolInputPreviewPlaceholder,
  TranscriptPlaceholder,
  UpdateBannerPlaceholder,
  UpdateNoticePlaceholder,
  UpdatesSettingsPlaceholder,
  WorktreeCleanupPlaceholder,
  WorktreeNoticePlaceholder,
} from './placeholders';
import type { SettingsSection, ShellRequestOf } from './requests';

/**
 * Feature slots instead of cross imports (architecture §2.3 d/e, ADR-017): the shell renders the
 * shell slots for the selected session; features use each other's components only through the
 * feature slots. WP-20 fills them in App.tsx; playgrounds set their own. Unset slots render the
 * neutral placeholders of WP-14.
 */
export interface FeatureSlots {
  // Shell slots (AppShell renders them for the selected session)
  /** WP-15 TranscriptView. */
  Transcript: ComponentType<{ sessionKey: string }>;
  /** WP-16 DecisionBar (docked above the composer). */
  DecisionBar: ComponentType<{ sessionKey: string }>;
  /** WP-16 Composer. */
  Composer: ComponentType<{ sessionKey: string }>;
  /**
   * Tab "Plan" of the side panel (shell/side-panel/SidePanelHost renders the frame, Phase 3
   * ADR-150; until Phase 3 the slot `SidePanel`): the content only – header row, plan text.
   */
  PlanPanel: ComponentType<{ sessionKey: string }>;
  // Phase 3 (WP-50 §4.14 C, ADR-150): further side panel tabs and the task strip
  /** WP-54: tab "Datei" – the viewer of one file. */
  FilePanel: ComponentType<FilePanelSlotProps>;
  /** WP-54: tab "Dateien" – "Dateien dieser Session" (ADR-145). */
  FilesPanel: ComponentType<{ sessionKey: string }>;
  /** WP-55: tab "Aufgaben" – background tasks (ADR-149). */
  TasksPanel: ComponentType<{ sessionKey: string }>;
  /** WP-55: the pinned task list directly above the composer (SessionPane). */
  TaskStrip: ComponentType<{ sessionKey: string }>;
  /**
   * WP-69 (features/transcript): tab "Agent" – the read-only transcript of one subagent, polled
   * while it runs (request `openSubagent`).
   */
  SubagentPanel: ComponentType<SubagentPanelSlotProps>;
  /**
   * WP-99 (features/terminal, ADR-239): tab "Terminal" – shells of this session's folder in a pseudo
   * console of this computer. The frame shows the tab only when `useTerminalAvailable(sessionKey)`.
   */
  TerminalPanel: ComponentType<{ sessionKey: string }>;
  // Feature slots
  /**
   * WP-16 → WP-15 (plan card via tool_call.decision). Rule (architecture §2.3e, ADR-031):
   * renders open and expired decisions (`useDecision ≠ null`) and returns `null` once resolved.
   * `placement: 'bar'` is the ONLY operable instance; `placement: 'transcript'` is read-only (plan
   * text, status, button "Go to decision" → `focusDecision`, decision-focus.ts). After the
   * resolution WP-15 draws the final state itself from `tool_call.decision.outcome` + `input`.
   */
  DecisionCard: ComponentType<DecisionCardSlotProps>;
  /**
   * WP-15 → WP-16 (plan text, option previews). `sessionKey`: host of blob links (R1W-20).
   * Phase 3: `baseDir` resolves relative file references (viewer of a Markdown file, WP-54).
   */
  Markdown: ComponentType<{ text: string; sessionKey?: string; baseDir?: string }>;
  /** WP-15 → WP-16 (diff preview in permission cards). `sessionKey`: host of capped inputs (blobs). */
  ToolInputPreview: ComponentType<{ toolName: string; input: JsonValue; sessionKey?: string }>;
  // Phase 2 (WP-30 §4.14 C)
  /**
   * WP-38 (features/preferences): the settings page as a large dialog; the shell opens it on the
   * request `{kind: 'settings'}` (shell/requests.ts). `section` null = the first section.
   */
  SettingsPage: ComponentType<SettingsPageSlotProps>;
  /** WP-36 (features/profiles): profile list + editor, rendered by the settings page (section `profiles`). */
  ProfilesSettings: ComponentType<ProfilesSettingsSlotProps>;
  /**
   * Phase 3, WP-54 (features/files) → transcript, decisions, panels: a clickable file reference
   * with its actions (viewer, editor, Explorer – ADR-144). The placeholder renders the text only.
   */
  FileLink: ComponentType<FileLinkSlotProps>;
  // WP-87/88 (features/updates): updates in the app; the settings section also for a managed host (WP-149)
  /** Head of the sidebar: "Parallax <v> available" / "Ready – restart"; `compact` = collapsed rail. */
  UpdateNotice: ComponentType<UpdateNoticeSlotProps>;
  /** Inside ShellBanners: "Updated to <v>" / "Update to <v> failed, back on <v>". */
  UpdateBanner: ComponentType<NoSlotProps>;
  /** Settings section `updates`. */
  UpdatesSettings: ComponentType<UpdatesSettingsSlotProps>;
  // WP-110 (Ausbau 1)
  /**
   * WP-113 (features/changes): tab "Änderungen" – diff of the session, review comments, git bar. The
   * frame shows the tab only when the session's host has `HostState.features.git`.
   */
  ChangesPanel: ComponentType<{ sessionKey: string }>;
  /**
   * WP-114 (features/worktrees): the cleanup dialog of a worktree session; mounted once by the
   * AppShell, opened by the request `worktree.cleanup`.
   */
  WorktreeCleanup: ComponentType<NoSlotProps>;
  /**
   * WP-114: the worktree's state above the task strip of a session (being created, setup running or
   * failed with "Start anyway" / "Show output"); renders nothing otherwise.
   */
  WorktreeNotice: ComponentType<{ sessionKey: string }>;
  /** WP-115 (features/search): the search dialog; mounted once by the AppShell, request `search.open`. */
  SearchDialog: ComponentType<NoSlotProps>;
  // WP-160
  /**
   * features/schedules: the dialog "Schedules" (list, history, form). Rendered by `SchedulesHost` (AppShell)
   * only while open – the slot may be lazy; the host takes the request `schedules` at once.
   */
  Schedules: ComponentType<SchedulesSlotProps>;
}

/** A slot without props. */
export type NoSlotProps = Record<string, never>;

export interface UpdateNoticeSlotProps {
  compact: boolean;
}

export interface FilePanelSlotProps {
  sessionKey: string;
  /** Absolute Windows path. */
  path: string;
  line: number | null;
  col: number | null;
}

export interface SubagentPanelSlotProps {
  sessionKey: string;
  /** The agent id (`task_started.task_id`, the name of its transcript file `agent-<id>.jsonl`). */
  agentId: string;
  /** Title of its Agent card (description, else type). */
  title: string;
  subagentType: string | null;
}

/** inline = text link, chip = file chip, menu = actions button only. */
export type FileLinkVariant = 'inline' | 'chip' | 'menu';

export interface FileLinkSlotProps {
  sessionKey: string;
  /**
   * Absolute path on the session's host (callers resolve relative paths against the cwd with the
   * host's rules, WP-104).
   */
  path: string;
  line?: number | null;
  col?: number | null;
  /** true: link only after a successful file.statMany (text references); false: always (tool inputs). */
  verify?: boolean;
  /** inline = text link, chip = file chip, menu = actions button only. */
  variant?: FileLinkVariant;
  /** Visible text; default: path tail. */
  children?: ReactNode;
}

export interface ProfilesSettingsSlotProps {
  /**
   * WP-149: the computer whose profiles are shown and edited – this one when absent or null, else a
   * coupled computer this window may manage (level `manage`, WP-76 §B.13).
   */
  hostId?: HostId | null;
  /**
   * R4W-01: reports whether the editor holds unsaved changes, so the settings page can ask before
   * it closes (Esc, X, outside click, a new `settings` request). Optional: without it nothing asks.
   */
  onDirtyChange?: (dirty: boolean) => void;
}

/** WP-149: section `updates` of this computer (absent/null) or of a managed coupled computer. */
export interface UpdatesSettingsSlotProps {
  hostId?: HostId | null;
}

/** WP-160: the request that opened the dialog (a new request while open replaces it, `seq` counts up). */
export interface SchedulesSlotProps {
  request: ShellRequestOf<'schedules'>;
  seq: number;
  onClose: () => void;
}

export interface SettingsPageSlotProps {
  section: SettingsSection | null;
  onClose: () => void;
}

export type DecisionCardPlacement = 'transcript' | 'bar';

export interface DecisionCardSlotProps {
  sessionKey: string;
  decisionId: DecisionId;
  placement: DecisionCardPlacement;
}

export const DEFAULT_FEATURE_SLOTS: FeatureSlots = {
  Transcript: TranscriptPlaceholder,
  DecisionBar: DecisionBarPlaceholder,
  Composer: ComposerPlaceholder,
  PlanPanel: PlanPanelPlaceholder,
  FilePanel: FilePanelPlaceholder,
  FilesPanel: FilesPanelPlaceholder,
  TasksPanel: TasksPanelPlaceholder,
  TaskStrip: TaskStripPlaceholder,
  SubagentPanel: SubagentPanelPlaceholder,
  TerminalPanel: TerminalPanelPlaceholder,
  DecisionCard: DecisionCardPlaceholder,
  Markdown: MarkdownPlaceholder,
  ToolInputPreview: ToolInputPreviewPlaceholder,
  SettingsPage: SettingsPagePlaceholder,
  ProfilesSettings: ProfilesSettingsPlaceholder,
  FileLink: FileLinkPlaceholder,
  UpdateNotice: UpdateNoticePlaceholder,
  UpdateBanner: UpdateBannerPlaceholder,
  UpdatesSettings: UpdatesSettingsPlaceholder,
  ChangesPanel: ChangesPanelPlaceholder,
  WorktreeCleanup: WorktreeCleanupPlaceholder,
  WorktreeNotice: WorktreeNoticePlaceholder,
  SearchDialog: SearchDialogPlaceholder,
  Schedules: SchedulesPlaceholder,
};

const FeatureSlotsContext = createContext<FeatureSlots>(DEFAULT_FEATURE_SLOTS);

/**
 * Sets slots for the subtree; unset (or `undefined`) slots keep the parent's value. Pass a
 * module-level constant (a new object on every render re-renders all consumers).
 */
export function FeatureSlotsProvider({
  slots,
  children,
}: {
  slots: Partial<FeatureSlots>;
  children: ReactNode;
}) {
  const parent = useContext(FeatureSlotsContext);
  const value = useMemo<FeatureSlots>(
    () => ({
      Transcript: slots.Transcript ?? parent.Transcript,
      DecisionBar: slots.DecisionBar ?? parent.DecisionBar,
      Composer: slots.Composer ?? parent.Composer,
      PlanPanel: slots.PlanPanel ?? parent.PlanPanel,
      FilePanel: slots.FilePanel ?? parent.FilePanel,
      FilesPanel: slots.FilesPanel ?? parent.FilesPanel,
      TasksPanel: slots.TasksPanel ?? parent.TasksPanel,
      TaskStrip: slots.TaskStrip ?? parent.TaskStrip,
      SubagentPanel: slots.SubagentPanel ?? parent.SubagentPanel,
      TerminalPanel: slots.TerminalPanel ?? parent.TerminalPanel,
      DecisionCard: slots.DecisionCard ?? parent.DecisionCard,
      Markdown: slots.Markdown ?? parent.Markdown,
      ToolInputPreview: slots.ToolInputPreview ?? parent.ToolInputPreview,
      SettingsPage: slots.SettingsPage ?? parent.SettingsPage,
      ProfilesSettings: slots.ProfilesSettings ?? parent.ProfilesSettings,
      FileLink: slots.FileLink ?? parent.FileLink,
      UpdateNotice: slots.UpdateNotice ?? parent.UpdateNotice,
      UpdateBanner: slots.UpdateBanner ?? parent.UpdateBanner,
      UpdatesSettings: slots.UpdatesSettings ?? parent.UpdatesSettings,
      ChangesPanel: slots.ChangesPanel ?? parent.ChangesPanel,
      WorktreeCleanup: slots.WorktreeCleanup ?? parent.WorktreeCleanup,
      WorktreeNotice: slots.WorktreeNotice ?? parent.WorktreeNotice,
      SearchDialog: slots.SearchDialog ?? parent.SearchDialog,
      Schedules: slots.Schedules ?? parent.Schedules,
    }),
    [parent, slots],
  );
  return <FeatureSlotsContext value={value}>{children}</FeatureSlotsContext>;
}

/** The current slots (never undefined: placeholders where nothing is set). */
export function useFeatureSlots(): FeatureSlots {
  return useContext(FeatureSlotsContext);
}
