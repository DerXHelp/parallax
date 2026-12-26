import {
  BellIcon,
  DownloadIcon,
  FolderGit2Icon,
  FolderOpenIcon,
  InfoIcon,
  LayersIcon,
  NetworkIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  TerminalIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import type { HostState, RemoteHost } from '@shared/model';
import { useI18n, useT } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { focusedElement, useReturnFocus } from '@web/lib/return-focus';
import { SETTINGS_SECTIONS, useShellRequestHandler, type SettingsSection } from '@web/shell/requests';
import { DEFAULT_FEATURE_SLOTS, useFeatureSlots, type SettingsPageSlotProps } from '@web/shell/slots';
import { useHostState } from '@web/state/hooks';
import { useManagedHosts } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@web/ui/dialog';
import { DiscardConfirm } from '@web/ui/discard-confirm';
import { Label } from '@web/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@web/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@web/ui/tabs';
import { AboutSection } from './sections/AboutSection';
import { ConsoleSection } from './sections/ConsoleSection';
import { FilesSection } from './sections/FilesSection';
import { GeneralSection } from './sections/GeneralSection';
import { MultiHostSection } from './sections/MultiHostSection';
import { NotificationsSection } from './sections/NotificationsSection';
import { ProjectsSection } from './sections/ProjectsSection';
import { ServerSection } from './sections/ServerSection';
import { SessionsSection } from './sections/SessionsSection';
import { useSettingsEditor, type SettingsEditor } from './state/settings-editor';

/** The sections of the page: the shell's sections (`SETTINGS_SECTIONS`, requests can open them). */
type PageSection = SettingsSection;
const PAGE_SECTIONS: readonly PageSection[] = SETTINGS_SECTIONS;
/**
 * WP-107 (WP-76 §B.13): the sections for another computer at the level "Manage" – its stored
 * settings without the ones of this window (language, theme, notifications) and of programs on its
 * desktop (editor, console; never remotely). WP-110: `projects` – the settings per project are
 * stored on that computer (setup runs there). WP-149: its profiles and updates (the slots take the
 * `hostId`). Not its "Several computers" section (the coupling is edited on each side itself).
 */
const REMOTE_SECTIONS: readonly PageSection[] = [
  'sessions',
  'projects',
  'profiles',
  'server',
  'updates',
  'about',
];

function sectionsFor(hostId: HostId): readonly PageSection[] {
  return hostId === LOCAL_HOST_ID ? PAGE_SECTIONS : REMOTE_SECTIONS;
}

const SECTION_ICONS: Readonly<Record<PageSection, LucideIcon>> = {
  general: SlidersHorizontalIcon,
  notifications: BellIcon,
  sessions: LayersIcon,
  files: FolderOpenIcon,
  console: TerminalIcon,
  projects: FolderGit2Icon,
  profiles: UsersIcon,
  server: ServerIcon,
  multiHost: NetworkIcon,
  updates: DownloadIcon,
  about: InfoIcon,
};

function isSection(value: string): value is PageSection {
  return PAGE_SECTIONS.some((section) => section === value);
}

/**
 * Sections with a form of their own ("Save"): they stay mounted once opened, report unsaved changes
 * and the page asks before it closes over them (R4W-01; WP-167: the editor form of "Files" too).
 */
const FORM_SECTIONS = ['files', 'profiles'] as const satisfies readonly PageSection[];
type FormSection = (typeof FORM_SECTIONS)[number];

function isFormSection(section: PageSection): section is FormSection {
  return FORM_SECTIONS.some((candidate) => candidate === section);
}

const NOTHING_UNSAVED: Readonly<Record<FormSection, boolean>> = { files: false, profiles: false };

/** What the line under the title says: when changes of the section are saved (WP-167). */
function descriptionKey(section: PageSection) {
  if (section === 'files' || section === 'profiles') return `preferences.descriptions.${section}` as const;
  if (section === 'updates' || section === 'about') return 'preferences.descriptions.info';
  return 'preferences.descriptions.immediate';
}

/**
 * The inline question while a form holds unsaved changes (R4W-01): before the page closes, or
 * (WP-149) before it shows another computer – `section` is where the page goes then.
 */
type DiscardQuestion = { kind: 'close' } | { kind: 'host'; hostId: HostId; section: PageSection | null };

/**
 * Section "Profiles": the profile list and editor of WP-36 (slot `ProfilesSettings`). WP-149: of the
 * chosen computer; a new computer mounts the editor anew (no draft or selection of the previous one).
 */
function ProfilesSection({
  hostId,
  onDirtyChange,
}: {
  hostId: HostId;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useT();
  const { ProfilesSettings } = useFeatureSlots();
  if (ProfilesSettings === DEFAULT_FEATURE_SLOTS.ProfilesSettings) {
    return <p className="text-muted-foreground text-xs">{t('preferences.profiles.unavailable')}</p>;
  }
  return <ProfilesSettings key={hostId} hostId={hostId} onDirtyChange={onDirtyChange} />;
}

/** Section "Updates" (WP-87): the `UpdatesSettings` slot of features/updates (WP-149: of the chosen computer). */
function UpdatesSection({ hostId }: { hostId: HostId }) {
  const t = useT();
  const { UpdatesSettings } = useFeatureSlots();
  if (UpdatesSettings === DEFAULT_FEATURE_SLOTS.UpdatesSettings) {
    return <p className="text-muted-foreground text-xs">{t('preferences.updates.unavailable')}</p>;
  }
  return <UpdatesSettings key={hostId} hostId={hostId} />;
}

function SectionContent({
  section,
  editor,
  hostId,
  hostState,
  onFilesDirtyChange,
  onProfilesDirtyChange,
}: {
  section: PageSection;
  editor: SettingsEditor;
  hostId: HostId;
  hostState: HostState | null;
  onFilesDirtyChange: (dirty: boolean) => void;
  onProfilesDirtyChange: (dirty: boolean) => void;
}) {
  switch (section) {
    case 'general':
      return <GeneralSection editor={editor} hostId={hostId} />;
    case 'notifications':
      return <NotificationsSection editor={editor} hostState={hostState} />;
    case 'sessions':
      return <SessionsSection editor={editor} hostState={hostState} />;
    case 'files':
      // Phase 3 (WP-58): the editor for "Open in editor" (settings.editor, ADR-144).
      return <FilesSection editor={editor} hostState={hostState} onDirtyChange={onFilesDirtyChange} />;
    case 'console':
      // WP-97: "Open shell in folder" (settings.console, ADR-238).
      return <ConsoleSection editor={editor} hostState={hostState} />;
    case 'projects':
      // WP-110 (ADR-251): settings per project (settings.projects; WP-114).
      return <ProjectsSection editor={editor} hostState={hostState} hostId={hostId} />;
    case 'profiles':
      return <ProfilesSection hostId={hostId} onDirtyChange={onProfilesDirtyChange} />;
    case 'server':
      return <ServerSection editor={editor} hostState={hostState} />;
    case 'multiHost':
      return <MultiHostSection hostState={hostState} />;
    case 'updates':
      return <UpdatesSection hostId={hostId} />;
    case 'about':
      return <AboutSection hostState={hostState} />;
  }
}

/**
 * WP-107: which computer the page edits – shown only when another computer may be managed
 * (`useManagedHosts`, the level "Manage"). Display only: the other computer's hub checks again.
 * WP-149: `onChange` returns true while the page asks first – then the question takes the focus
 * once the menu closed (`onAsked`), instead of the menu handing it back to its trigger.
 */
function HostChoice({
  hostId,
  managed,
  onChange,
  onAsked,
}: {
  hostId: HostId;
  managed: readonly RemoteHost[];
  onChange: (hostId: HostId) => boolean;
  onAsked: () => void;
}) {
  const t = useT();
  const id = useId();
  const asking = useRef(false);
  const other = managed.find((host) => host.hostId === hostId) ?? null;
  return (
    <div data-slot="settings-host" className="grid gap-1 border-b px-5 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor={id} className="text-xs">
          {t('preferences.manage.computer')}
        </Label>
        <Select
          value={hostId}
          onValueChange={(value) => {
            asking.current = onChange(managed.some((host) => host.hostId === value) ? value : LOCAL_HOST_ID);
          }}
        >
          <SelectTrigger id={id} data-action="settings-host" className="w-60 justify-between">
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            onCloseAutoFocus={(event) => {
              if (!asking.current) return;
              asking.current = false;
              event.preventDefault();
              onAsked();
            }}
          >
            <SelectItem value={LOCAL_HOST_ID}>{t('preferences.manage.thisComputer')}</SelectItem>
            {managed.map((host) => (
              <SelectItem key={host.hostId} value={host.hostId}>
                {t('preferences.manage.managed', { name: host.name })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {other === null ? null : (
        <p data-slot="settings-host-hint" className="text-muted-foreground text-2xs leading-relaxed">
          {t('preferences.manage.hint', { name: other.name })}
        </p>
      )}
    </div>
  );
}

/**
 * The settings page (WP-38, slot `SettingsPage`): a large dialog – modal is fine here, nothing
 * waits for the user; sessions keep running, Esc closes – with the sections on the left (vertical
 * tabs, arrow keys) and the chosen one on the right, starting at the requested section. Every
 * change is saved at once (`settings.update` with the whole top-level field, rollback + hint on
 * failure – state/settings-editor.ts).
 *
 * Unsaved drafts (R4W-01, WP-167): the sections "Profiles" and "Files" stay mounted once opened
 * (hidden while another section shows), so a draft survives switching sections; closing (Esc, X,
 * click outside) while one of them reports unsaved changes asks inline first; a `settings` request
 * while the page is open only switches the section – the page is never mounted anew. A field that
 * saves when it loses the focus is left first (`commitField`), so closing or switching never drops
 * what was typed.
 *
 * WP-107 (Verwalten-Ansicht): with a computer at the level "Manage" the page can edit that
 * computer's settings instead (`settings.update` over its connection); a section it does not offer
 * there brings the page back to this computer. WP-149: also its profiles and updates; switching the
 * computer while a form holds unsaved changes asks inline first, like closing.
 */
export function SettingsPage({ section, onClose }: SettingsPageSlotProps) {
  const { t, tError, format } = useI18n();
  const [current, setCurrent] = useState<PageSection>(section ?? 'general');
  // A section with a form is mounted on its first visit and then kept (forceMount + hidden).
  const [kept, setKept] = useState<readonly PageSection[]>(() => (isFormSection(current) ? [current] : []));
  const [unsaved, setUnsaved] = useState(NOTHING_UNSAVED);
  const unsavedSections = FORM_SECTIONS.filter((value) => unsaved[value]);
  const [question, setQuestion] = useState<DiscardQuestion | null>(null);
  const [refocus, setRefocus] = useState(0);
  const askedFrom = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const managed = useManagedHosts();
  const [target, setTarget] = useState<HostId>(LOCAL_HOST_ID);
  // A computer whose level went down (or that was removed) falls back to this one.
  const hostId = managed.some((host) => host.hostId === target) ? target : LOCAL_HOST_ID;
  const sections = sectionsFor(hostId);
  const editor = useSettingsEditor(hostId);
  const hostState = useHostState(hostId);
  // The section shown: another computer offers only some of them.
  const shown = sections.includes(current) ? current : (sections[0] ?? 'general');
  // The page is opened by a request (menu, `/settings` …): the focus goes back to where it was.
  const onCloseAutoFocus = useReturnFocus(true);

  const onFilesDirtyChange = useCallback((dirty: boolean) => {
    setUnsaved((state) => (state.files === dirty ? state : { ...state, files: dirty }));
  }, []);
  const onProfilesDirtyChange = useCallback((dirty: boolean) => {
    setUnsaved((state) => (state.profiles === dirty ? state : { ...state, profiles: dirty }));
  }, []);

  /**
   * Leaves the field being edited: what it saves on blur is saved before its section goes away
   * (React reports no blur for a field that is unmounted). A tab keeps the focus (arrow keys).
   */
  const commitField = () => {
    const active = focusedElement();
    const panel = active?.closest('[role="tabpanel"]') ?? null;
    if (panel !== null && contentRef.current?.contains(panel) === true) active?.blur();
  };

  const openSection = (next: PageSection) => {
    setCurrent(next);
    if (isFormSection(next)) setKept((state) => (state.includes(next) ? state : [...state, next]));
  };

  /** Shows another computer (and a section there); its forms start fresh. */
  const switchHost = (next: HostId, nextSection: PageSection | null) => {
    setQuestion(null);
    if (next !== hostId) setUnsaved(NOTHING_UNSAVED);
    setTarget(next);
    if (nextSection !== null) openSection(nextSection);
  };

  /**
   * WP-149: another computer – at once, or after asking while a form holds unsaved changes (its
   * draft belongs to the computer shown now). True = the page asks first.
   */
  const changeHost = (next: HostId, nextSection: PageSection | null): boolean => {
    if (next === hostId) {
      if (nextSection !== null) openSection(nextSection);
      return false;
    }
    if (unsavedSections.length > 0) {
      setQuestion({ kind: 'host', hostId: next, section: nextSection });
      return true;
    }
    switchHost(next, nextSection);
    return false;
  };

  const showSection = (next: PageSection) => {
    // A section the other computer does not offer brings the page back to this computer.
    if (!sectionsFor(hostId).includes(next)) {
      changeHost(LOCAL_HOST_ID, next);
      return;
    }
    openSection(next);
  };

  // A changed `section` from the host (a request while open) switches the section, no remount.
  const [requested, setRequested] = useState(section);
  if (section !== requested) {
    setRequested(section);
    if (section !== null) showSection(section);
  }
  // While open, the page takes `settings` requests itself (the newest handler wins): it shows the
  // requested section – also the same one again – and keeps everything else.
  useShellRequestHandler('settings', (request) => {
    if (request.section !== undefined) {
      commitField();
      showSection(request.section);
    }
    return true;
  });

  const requestClose = () => {
    const from = focusedElement();
    commitField();
    if (unsavedSections.length === 0) {
      onClose();
      return;
    }
    askedFrom.current = from;
    setQuestion({ kind: 'close' });
  };

  /** "Keep editing": back to the unsaved form – to the field the user left, else its tab. */
  const keepEditing = () => {
    setQuestion(null);
    const [first] = unsavedSections;
    if (first !== undefined && !unsavedSections.some((value) => value === shown)) openSection(first);
    setRefocus((value) => value + 1);
  };

  useEffect(() => {
    if (refocus === 0) return;
    const target = askedFrom.current;
    askedFrom.current = null;
    const panel = target?.closest('[role="tabpanel"]') ?? null;
    if (target?.isConnected === true && panel !== null && !panel.hasAttribute('hidden')) {
      target.focus();
      return;
    }
    contentRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [refocus]);

  const unsavedNames = format.list(unsavedSections.map((value) => t(`preferences.sections.${value}`)));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent
        ref={contentRef}
        data-slot="settings-page"
        className="flex h-[min(85vh,42rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
        onEscapeKeyDown={(event) => {
          // Esc while asking = "Keep editing" (the question goes away, the page stays).
          if (question === null) return;
          event.preventDefault();
          keepEditing();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className="border-b px-5 py-3.5">
          <DialogTitle className="text-base">{t('preferences.title')}</DialogTitle>
          <DialogDescription>{t(descriptionKey(shown))}</DialogDescription>
        </DialogHeader>
        {managed.length === 0 ? null : (
          <HostChoice
            hostId={hostId}
            managed={managed}
            onChange={(next) => {
              askedFrom.current = focusedElement();
              commitField();
              return changeHost(next, null);
            }}
            onAsked={() => {
              keepRef.current?.focus();
            }}
          />
        )}
        {question === null ? null : (
          <div className="border-b px-5 py-2.5">
            <DiscardConfirm
              slot={question.kind === 'close' ? 'settings-close-confirm' : 'settings-switch-confirm'}
              title={t('preferences.closeConfirm.title')}
              keepLabel={t('preferences.closeConfirm.keep')}
              discardLabel={
                question.kind === 'close'
                  ? t('preferences.closeConfirm.discard')
                  : t('preferences.closeConfirm.discardSwitch')
              }
              keepAction="settings-keep-editing"
              discardAction={question.kind === 'close' ? 'settings-discard-close' : 'settings-discard-switch'}
              keepRef={keepRef}
              onKeep={keepEditing}
              onDiscard={() => {
                if (question.kind === 'close') onClose();
                else switchHost(question.hostId, question.section);
              }}
            >
              {t(
                question.kind === 'close'
                  ? 'preferences.closeConfirm.description'
                  : 'preferences.closeConfirm.switchDescription',
                { sections: unsavedNames },
              )}
            </DiscardConfirm>
          </div>
        )}
        {editor.error === null ? null : (
          <div className="border-b px-5 py-2.5">
            <Alert
              tone="error"
              title={t('settings.saveFailed')}
              actions={
                <Button
                  size="sm"
                  variant="outline"
                  data-action="settings-error-dismiss"
                  onClick={editor.dismissError}
                >
                  {t('preferences.dismissError')}
                </Button>
              }
            >
              {tError(editor.error)}
            </Alert>
          </div>
        )}
        <Tabs
          orientation="vertical"
          value={shown}
          onValueChange={(value) => {
            if (!isSection(value)) return;
            commitField();
            showSection(value);
          }}
          className="flex min-h-0 flex-1 flex-row gap-0"
        >
          <TabsList
            aria-label={t('preferences.sections.label')}
            className="bg-muted/30 h-auto w-48 shrink-0 flex-col items-stretch justify-start gap-0.5 overflow-y-auto border-r border-b-0 p-2"
          >
            {sections.map((value) => {
              const Icon = SECTION_ICONS[value];
              const marked = isFormSection(value) && unsaved[value];
              return (
                <TabsTrigger
                  key={value}
                  value={value}
                  data-section={value}
                  data-unsaved={marked ? 'true' : undefined}
                  className="hover:bg-accent/60 data-[state=active]:bg-accent data-[state=active]:text-accent-foreground mb-0 h-7 justify-start gap-2 rounded-md border-b-0 px-2 font-normal data-[state=active]:font-medium"
                >
                  <Icon aria-hidden />
                  {t(`preferences.sections.${value}`)}
                  {marked ? (
                    <>
                      <span aria-hidden className="bg-warning ml-auto size-1.5 shrink-0 rounded-full" />
                      <span className="sr-only">{t('preferences.sections.unsaved')}</span>
                    </>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {PAGE_SECTIONS.map((value) => {
            const mounted = kept.includes(value) && sections.includes(value);
            return (
              <TabsContent
                key={value}
                value={value}
                {...(mounted ? { forceMount: true, hidden: shown !== value } : {})}
                // The sticky action bar of the profile editor ends at the panel's bottom edge (V3-06).
                className={cn('min-h-0 overflow-y-auto px-6 pt-5', value === 'profiles' ? 'pb-0' : 'pb-5')}
              >
                <h3 className="mb-4 text-sm font-semibold">{t(`preferences.sections.${value}`)}</h3>
                <SectionContent
                  section={value}
                  editor={editor}
                  hostId={hostId}
                  hostState={hostState}
                  onFilesDirtyChange={onFilesDirtyChange}
                  onProfilesDirtyChange={onProfilesDirtyChange}
                />
              </TabsContent>
            );
          })}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
