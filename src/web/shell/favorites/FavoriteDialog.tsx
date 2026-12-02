import { CheckIcon, FolderSearchIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { LIMITS, profileIdSchema, type BlobId, type HostId, type ProfileId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import {
  DEFAULT_FAVORITE_SYMBOL,
  PROFILE_COLORS,
  profileColorSchema,
  type Favorite,
  type ProfileColor,
} from '@shared/model';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { suggestedLetters, withFolderLook, withoutFolderLook } from '@web/lib/favorite-list';
import { FAVORITE_LETTERS_MAX, favoriteLetters, favoriteName, findFavorite } from '@web/lib/favorites';
import {
  FolderImageError,
  pictureOf,
  type FolderImage,
  type FolderImageProblem,
} from '@web/lib/folder-image';
import { useReturnFocus } from '@web/lib/return-focus';
import { transferFiles } from '@web/lib/transfer-files';
import { UploadError } from '@web/lib/upload';
import { errorPayloadOf } from '@web/state/connection';
import {
  changeFolderLists,
  getFolderLook,
  useEditableHosts,
  useHostFavorites,
  useHostFolderIcons,
} from '@web/state/favorite-changes';
import { useCanEditFolderIcons } from '@web/state/favorites';
import { useHostState } from '@web/state/hooks';
import { useHostPaths } from '@web/state/host-platform';
import { useHostLabels } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@web/ui/dialog';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@web/ui/select';
import { Spinner } from '@web/ui/spinner';
import { Switch } from '@web/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@web/ui/toggle-group';
import { HostSelect } from '../hosts/HostSelect';
import { FolderBrowser } from '../new-session/FolderBrowser';
import { ProfileColorDot } from '../new-session/profile-status';
import { FAVORITE_TEXT } from './favorite-colors';
import { prepareImage, uploadFolderImage } from './favorite-image';
import { FAVORITE_SOLID } from './favorite-swatches';
import { FAVORITE_SYMBOL_SLUGS, FAVORITE_SYMBOLS, isFavoriteSymbol } from './favorite-symbols';
import { FavoriteIcon } from './FavoriteIcon';
import { FavoriteImagePicker } from './FavoriteImagePicker';
import { favoritesTabStop } from './FavoritesToolbar';
import { useFavoriteT } from './i18n-lazy';

/** Value of the profile choice "Default profile" (no profile id looks like it). */
const DEFAULT_PROFILE = 'default';

type Mark = 'symbol' | 'letters' | 'image';

/**
 * WP-128: the picture of the dialog – stored on the computer, or chosen here. A chosen one keeps the blob of
 * its last upload with the computer it went to (a refused save, then another computer: it goes up again).
 */
type Picture =
  | { kind: 'stored'; blobId: BlobId }
  | { kind: 'new'; image: FolderImage; url: string; uploaded: { hostId: HostId; blobId: BlobId } | null };

/** The first color no folder of the computer has yet (a new one is told apart at once). */
function unusedColor(favorites: readonly Pick<Favorite, 'color'>[]): ProfileColor {
  const free = PROFILE_COLORS.filter((color) => favorites.every((favorite) => favorite.color !== color));
  // Slate looks like the plain folder symbol: last.
  return free.find((color) => color !== 'slate') ?? free[0] ?? 'blue';
}

/** A text field takes a paste of text; a picture in the clipboard goes elsewhere only without text. */
function pastesText(event: ClipboardEvent): boolean {
  const target = event.target;
  const field = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
  return field && event.clipboardData.types.includes('text/plain');
}

/**
 * "Remember as favorite" / "Edit favorite" (WP-119, ADR-258): folder, short name, symbol or letters,
 * color and profile of one favorite – a lazy chunk, mounted by the NavigationLayer for the shell request
 * `favorite.edit`. `path` of a known favorite edits it; any other path (or none) makes a new one. It is
 * saved in the settings of its computer; a refusal shows in the dialog (ADR-126). Modal: it may also
 * open above "New session".
 *
 * WP-128 (ADR-269): the same dialog gives a folder only a look ("Folder icon…"): the switch "In the
 * favorites bar" decides the list (`settings.favorites` or `settings.folderIcons`; `bar` = its value for
 * a folder without an entry). A picture of its own (chosen, dropped or pasted) is scaled here and goes up
 * at "Save". Both only for a computer whose server keeps them (`features.folderIcons`).
 */
export function FavoriteDialog({
  hostId: initialHostId,
  path,
  bar,
  onClose,
}: {
  hostId: HostId;
  path: string | null;
  /** WP-128: the switch at the start – a favorite (true) or a look only (false); missing = as stored. */
  bar?: boolean;
  onClose: () => void;
}) {
  const ft = useFavoriteT();
  const { tError } = useI18n();
  const id = useId();
  const labels = useHostLabels();
  const editable = useEditableHosts();
  // The entry as it was when the dialog opened: another window may change the lists meanwhile.
  const [stored] = useState(() => (path === null ? null : getFolderLook(initialHostId, path)));
  const original = stored?.look ?? null;
  const [hostId, setHostId] = useState<HostId>(() =>
    path !== null || editable.includes(initialHostId) ? initialHostId : (editable[0] ?? initialHostId),
  );
  const favorites = useHostFavorites(hostId);
  const folderIcons = useHostFolderIcons(hostId);
  const looks = useCanEditFolderIcons(hostId);
  const rules = useHostPaths(hostId);
  const hostState = useHostState(hostId);
  const [folder, setFolder] = useState(original?.path ?? path ?? '');
  /** A path as a session or the folder browser gave it: kept exactly (only typed text is trimmed). */
  const [given, setGiven] = useState(folder);
  const [name, setName] = useState(original?.name ?? '');
  const [pinnedChoice, setPinned] = useState(bar ?? stored?.pinned ?? true);
  const [mark, setMark] = useState<Mark>(() => {
    if ((original?.image ?? null) !== null) return 'image';
    return original !== null && favoriteLetters(original.text) !== '' ? 'letters' : 'symbol';
  });
  const [symbol, setSymbol] = useState(original?.symbol ?? DEFAULT_FAVORITE_SYMBOL);
  const [letters, setLetters] = useState(favoriteLetters(original?.text ?? ''));
  const [color, setColor] = useState<ProfileColor>(
    original?.color ?? unusedColor([...favorites, ...folderIcons]),
  );
  const [profileId, setProfileId] = useState<ProfileId | null>(original?.profileId ?? null);
  const [picture, setPicture] = useState<Picture | null>(() => {
    const blobId = original?.image ?? null;
    return blobId === null ? null : { kind: 'stored', blobId };
  });
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<FolderImageProblem | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const returnFocus = useReturnFocus(true, favoritesTabStop);
  /** The file read last: an earlier one that finishes later must not win. */
  const readingFile = useRef<File | null>(null);
  const upload = useRef<AbortController | null>(null);

  // A chosen picture lives as a blob URL until it is replaced or the dialog closes.
  const pictureUrl = picture?.kind === 'new' ? picture.url : null;
  useEffect(
    () => () => {
      if (pictureUrl !== null) URL.revokeObjectURL(pictureUrl);
    },
    [pictureUrl],
  );
  useEffect(
    () => () => {
      upload.current?.abort();
      // A picture still being read belongs to a dialog that is gone (no blob URL for it).
      readingFile.current = null;
    },
    [],
  );

  const profiles = hostState?.profiles ?? [];
  const defaultProfile = profiles.find((profile) => profile.id === hostState?.defaultProfileId) ?? null;
  // A profile that is gone means the default one – the same as at the start of a session.
  const knownProfile = profiles.some((profile) => profile.id === profileId) ? profileId : null;
  const cwd = folder === given ? folder : folder.trim();
  // Without the server's support a folder is always a favorite and has no picture.
  const pinned = pinnedChoice || !looks;
  const shownMark: Mark = mark === 'image' && !looks ? 'symbol' : mark;
  const draft: Favorite = {
    path: cwd,
    name: name.trim(),
    symbol,
    text: shownMark === 'letters' ? favoriteLetters(letters) : '',
    color,
    profileId: knownProfile,
    image: shownMark === 'image' && picture?.kind === 'stored' ? picture.blobId : null,
  };
  const otherFavorite = cwd === '' ? null : findFavorite(favorites, cwd, rules);
  const otherIcon = cwd === '' || otherFavorite !== null ? null : findFavorite(folderIcons, cwd, rules);
  const other = otherFavorite ?? otherIcon;
  const ownKey = original === null ? null : rules.key(original.path);
  const taken = other !== null && rules.key(other.path) !== ownKey;
  // Full: the list it goes to has no room, and the folder is not in it yet.
  const full = pinned
    ? otherFavorite === null && !(stored?.pinned === true) && favorites.length >= LIMITS.favoritesMax
    : otherIcon === null && !(stored?.pinned === false) && folderIcons.length >= LIMITS.folderIconsMax;
  const needsPicture = shownMark === 'image' && picture === null;
  // The computer is chosen only for a new favorite without a folder, and only if there is a choice.
  const hostChoice = path === null && editable.length > 1;
  const host = labels.get(hostId);

  const run = (change: Promise<unknown>) => {
    setPending(true);
    setError(null);
    change.then(
      () => {
        setPending(false);
        onClose();
      },
      (caught: unknown) => {
        setPending(false);
        // An aborted upload belongs to a dialog that is gone.
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(caught instanceof UploadError ? caught.payload : errorPayloadOf(caught));
      },
    );
  };
  const save = () => {
    if (pending || reading || cwd === '' || full || needsPicture) return;
    const issue = rules.issue(cwd);
    if (issue !== null) {
      setError(makeError('PATH_REJECTED', { reason: issue }));
      return;
    }
    const target = hostId;
    const previousPath = original?.path ?? null;
    const commit = (look: Favorite) =>
      changeFolderLists(target, (lists, paths) => withFolderLook(lists, look, pinned, paths, previousPath));
    if (shownMark !== 'image' || picture?.kind !== 'new') {
      run(commit(draft));
      return;
    }
    // A new picture goes up first – to the folder's computer – then the look names it.
    const chosen = picture;
    if (chosen.uploaded?.hostId === target) {
      run(commit({ ...draft, image: chosen.uploaded.blobId }));
      return;
    }
    const controller = new AbortController();
    upload.current = controller;
    run(
      uploadFolderImage(target, chosen.image, controller.signal).then((blobId) => {
        setPicture({ ...chosen, uploaded: { hostId: target, blobId } });
        return commit({ ...draft, image: blobId });
      }),
    );
  };
  const remove = () => {
    if (pending || original === null) return;
    run(changeFolderLists(hostId, (lists, paths) => withoutFolderLook(lists, original.path, paths)));
  };
  const onFolder = (value: string) => {
    setFolder(value);
    setError(null);
  };
  const onPictureFile = (file: File) => {
    if (!looks || pending) return;
    setMark('image');
    setProblem(null);
    setError(null);
    setReading(true);
    readingFile.current = file;
    prepareImage(file).then(
      (image) => {
        if (readingFile.current !== file) return;
        setReading(false);
        setPicture({ kind: 'new', image, url: URL.createObjectURL(image.blob), uploaded: null });
      },
      (caught: unknown) => {
        if (readingFile.current !== file) return;
        setReading(false);
        setProblem(caught instanceof FolderImageError ? caught.problem : 'decode');
      },
    );
  };
  const takesPictures = looks && !pending;
  const onDragOver = (event: DragEvent) => {
    if (!takesPictures || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event: DragEvent) => {
    if (!takesPictures || !event.dataTransfer.types.includes('Files')) return;
    // Taken here: neither the drop zone of a session nor the window's drop guard sees it.
    event.preventDefault();
    const file = pictureOf(transferFiles(event.dataTransfer).files);
    if (file === null) {
      setMark('image');
      setProblem('decode');
      return;
    }
    onPictureFile(file);
  };
  const onPaste = (event: ClipboardEvent) => {
    if (!takesPictures || pastesText(event)) return;
    const file = pictureOf(transferFiles(event.clipboardData).files);
    if (file === null) return;
    event.preventDefault();
    onPictureFile(file);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        data-slot="favorite-dialog"
        data-kind={pinned ? 'favorite' : 'folder-icon'}
        className="sm:max-w-md"
        onDragOver={onDragOver}
        onDrop={onDrop}
        onPaste={onPaste}
        onOpenAutoFocus={(event) => {
          // The folder is known: the next thing to type is the name.
          if (path === null || nameRef.current === null) return;
          event.preventDefault();
          nameRef.current.focus();
        }}
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>
            {ft(
              pinned
                ? original === null || stored?.pinned === false
                  ? 'titleAdd'
                  : 'titleEdit'
                : original === null
                  ? 'titleAddIcon'
                  : 'titleEditIcon',
            )}
          </DialogTitle>
          {/* With the switch it says what the look does; the switch says what the bar adds. */}
          <DialogDescription>{ft(looks ? 'descriptionIcon' : 'description')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid grid-cols-[minmax(0,1fr)] gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div
            data-slot="favorite-preview"
            className="bg-sidebar border-sidebar-border flex min-w-0 items-center gap-2.5 rounded-md border p-2"
          >
            <FavoriteIcon
              favorite={draft}
              hostId={hostId}
              size="tile"
              imageSrc={shownMark === 'image' ? pictureUrl : null}
            />
            <span className="grid min-w-0 flex-1">
              <span
                className={cn(
                  'truncate',
                  cwd === '' && draft.name === '' ? 'text-muted-foreground' : 'font-medium',
                )}
              >
                {cwd === '' && draft.name === '' ? ft('namePlaceholder') : favoriteName(draft, rules)}
              </span>
              <span className="text-muted-foreground truncate font-mono text-2xs">
                {cwd === ''
                  ? ft(rules.flavor === 'win32' ? 'folderPlaceholder' : 'folderPlaceholderPosix')
                  : cwd}
              </span>
            </span>
            {host === undefined ? null : (
              <span className="text-muted-foreground max-w-32 shrink-0 truncate text-2xs">{host.name}</span>
            )}
          </div>

          {looks ? (
            <div className="flex items-start gap-2.5" data-slot="favorite-bar-choice">
              <Switch
                id={`${id}-bar`}
                checked={pinnedChoice}
                aria-describedby={`${id}-bar-hint`}
                className="mt-0.5"
                onCheckedChange={(checked) => {
                  setPinned(checked);
                  setError(null);
                }}
              />
              <div className="grid min-w-0 gap-0.5">
                <Label htmlFor={`${id}-bar`}>{ft('bar')}</Label>
                <p id={`${id}-bar-hint`} className="text-muted-foreground text-2xs">
                  {ft('barHint')}
                </p>
              </div>
            </div>
          ) : null}

          {hostChoice ? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <Label id={`${id}-host`}>{ft('host')}</Label>
              <HostSelect
                hosts={labels.list.filter((label) => editable.includes(label.hostId))}
                value={hostId}
                labelId={`${id}-host`}
                onValueChange={(next) => {
                  if (next === hostId) return;
                  setHostId(next);
                  // Folder and profile belong to a computer.
                  setProfileId(null);
                  onFolder('');
                }}
              />
            </div>
          ) : null}

          <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <Label htmlFor={`${id}-folder`}>{ft('folder')}</Label>
            <div className="flex gap-2">
              <Input
                id={`${id}-folder`}
                name="favorite-folder"
                value={folder}
                spellCheck={false}
                autoComplete="off"
                placeholder={ft(rules.flavor === 'win32' ? 'folderPlaceholder' : 'folderPlaceholderPosix')}
                aria-invalid={error?.code === 'PATH_REJECTED' ? true : undefined}
                aria-describedby={taken ? `${id}-exists` : undefined}
                className="font-mono text-xs"
                onChange={(event) => {
                  onFolder(event.target.value);
                }}
              />
              <FolderBrowser
                key={hostId}
                hostId={hostId}
                initialPath={folder}
                onSelect={(selected) => {
                  setGiven(selected);
                  onFolder(selected);
                }}
              >
                <Button variant="outline" data-action="favorite-browse">
                  <FolderSearchIcon aria-hidden />
                  {ft('browse')}
                </Button>
              </FolderBrowser>
            </div>
            {taken ? (
              <p id={`${id}-exists`} className="text-warning text-2xs">
                {ft(otherFavorite === null ? 'existsIcon' : 'exists')}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <Label htmlFor={`${id}-name`}>{ft('name')}</Label>
            <Input
              ref={nameRef}
              id={`${id}-name`}
              name="favorite-name"
              value={name}
              maxLength={LIMITS.favoriteNameChars}
              autoComplete="off"
              placeholder={cwd === '' ? ft('namePlaceholder') : favoriteName({ name: '', path: cwd }, rules)}
              aria-describedby={`${id}-name-hint`}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <p id={`${id}-name-hint`} className="text-muted-foreground text-2xs">
              {ft('nameHint')}
            </p>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label id={`${id}-mark`}>{ft('mark')}</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={shownMark}
                aria-labelledby={`${id}-mark`}
                data-slot="favorite-mark"
                onValueChange={(next) => {
                  if (next !== 'symbol' && next !== 'letters' && next !== 'image') return;
                  setMark(next);
                  if (next === 'letters' && letters === '' && (cwd !== '' || draft.name !== '')) {
                    setLetters(suggestedLetters(favoriteName(draft, rules)));
                  }
                }}
              >
                <ToggleGroupItem value="symbol" className="flex-none px-2">
                  {ft('markSymbol')}
                </ToggleGroupItem>
                <ToggleGroupItem value="letters" className="flex-none px-2">
                  {ft('markLetters')}
                </ToggleGroupItem>
                {looks ? (
                  <ToggleGroupItem value="image" className="flex-none px-2">
                    {ft('markImage')}
                  </ToggleGroupItem>
                ) : null}
              </ToggleGroup>
            </div>
            {shownMark === 'image' ? (
              <FavoriteImagePicker
                hasImage={picture !== null}
                busy={reading}
                problem={problem}
                onFile={onPictureFile}
              />
            ) : shownMark === 'symbol' ? (
              <ToggleGroup
                type="single"
                value={symbol}
                aria-label={ft('symbol')}
                data-slot="favorite-symbols"
                className="grid w-full grid-cols-12 gap-0.5"
                onValueChange={(next) => {
                  if (isFavoriteSymbol(next)) setSymbol(next);
                }}
              >
                {FAVORITE_SYMBOL_SLUGS.map((slug) => {
                  const Icon = FAVORITE_SYMBOLS[slug];
                  return (
                    <ToggleGroupItem
                      key={slug}
                      value={slug}
                      aria-label={ft(`symbols.${slug}`)}
                      title={ft(`symbols.${slug}`)}
                      className="h-7 rounded-md p-0 first:rounded-md last:rounded-md"
                    >
                      <Icon aria-hidden className={cn('size-4', slug === symbol && FAVORITE_TEXT[color])} />
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  name="favorite-letters"
                  value={letters}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={ft('letters')}
                  aria-describedby={`${id}-letters-hint`}
                  className="w-16 text-center font-semibold"
                  onChange={(event) => {
                    const { value } = event.target;
                    // A dead key or an IME is still composing: what it has so far is not text yet.
                    const composing =
                      event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing;
                    setLetters(composing ? value : favoriteLetters(value));
                  }}
                  onCompositionEnd={(event) => {
                    setLetters(favoriteLetters(event.currentTarget.value));
                  }}
                  maxLength={FAVORITE_LETTERS_MAX * 4}
                />
                <p id={`${id}-letters-hint`} className="text-muted-foreground text-2xs">
                  {ft('lettersHint')}
                </p>
              </div>
            )}
            {/* A picture brings its own colors. */}
            {shownMark === 'image' ? null : (
              <ToggleGroup
                type="single"
                value={color}
                aria-label={ft('color')}
                data-slot="favorite-colors"
                className="flex flex-wrap gap-1.5"
                onValueChange={(next) => {
                  const parsed = profileColorSchema.safeParse(next);
                  if (parsed.success) setColor(parsed.data);
                }}
              >
                {PROFILE_COLORS.map((value) => (
                  <ToggleGroupItem
                    key={value}
                    value={value}
                    aria-label={ft(`colors.${value}`)}
                    title={ft(`colors.${value}`)}
                    data-color={value}
                    className="data-[state=on]:ring-ring size-6 min-w-6 flex-none rounded-full p-0 first:rounded-full last:rounded-full data-[state=on]:bg-transparent data-[state=on]:ring-2"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'text-background flex size-4.5 items-center justify-center rounded-full',
                        FAVORITE_SOLID[value],
                      )}
                    >
                      {value === color ? <CheckIcon aria-hidden className="size-3" /> : null}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </div>

          {pinned && profiles.length > 1 ? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <Label id={`${id}-profile`} htmlFor={`${id}-profile-value`}>
                {ft('profile')}
              </Label>
              <Select
                value={knownProfile ?? DEFAULT_PROFILE}
                onValueChange={(value) => {
                  const parsed = profileIdSchema.safeParse(value);
                  setProfileId(value === DEFAULT_PROFILE || !parsed.success ? null : parsed.data);
                }}
              >
                <SelectTrigger
                  id={`${id}-profile-value`}
                  aria-describedby={`${id}-profile-hint`}
                  data-slot="favorite-profile"
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_PROFILE}>
                    {defaultProfile === null
                      ? ft('profileDefault')
                      : ft('profileDefaultNamed', { name: defaultProfile.name })}
                  </SelectItem>
                  {profiles.map((profile) => (
                    <SelectItem key={profile.id} value={profile.id}>
                      <ProfileColorDot color={profile.color} />
                      {profile.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p id={`${id}-profile-hint`} className="text-muted-foreground text-2xs">
                {ft('profileHint')}
              </p>
            </div>
          ) : null}

          {full ? (
            <Alert tone="warning" data-slot="favorite-full">
              {pinned
                ? ft('full', { max: LIMITS.favoritesMax })
                : ft('fullIcons', { max: LIMITS.folderIconsMax })}
            </Alert>
          ) : null}
          {error === null ? null : (
            <Alert tone="error" role="alert" data-slot="favorite-error">
              {tError(error)}
            </Alert>
          )}

          <DialogFooter>
            {original === null ? null : (
              <Button
                variant="ghost"
                disabled={pending}
                data-action="favorite-dialog-remove"
                className="sm:mr-auto"
                onClick={remove}
              >
                {ft(stored?.pinned === false ? 'removeIcon' : 'remove')}
              </Button>
            )}
            <Button variant="ghost" disabled={pending} onClick={onClose}>
              {ft('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={pending || reading || cwd === '' || full || needsPicture}
              data-action="favorite-save"
            >
              {pending ? <Spinner className="size-3" label={ft('saving')} /> : null}
              {ft(pending ? 'saving' : 'save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
