import { CheckIcon, FolderSearchIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { LIMITS, profileIdSchema, type HostId, type ProfileId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import {
  DEFAULT_FAVORITE_SYMBOL,
  PROFILE_COLORS,
  profileColorSchema,
  type Favorite,
  type Favorites,
  type ProfileColor,
} from '@shared/model';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { suggestedLetters, withFavorite, withoutFavorite } from '@web/lib/favorite-list';
import { FAVORITE_LETTERS_MAX, favoriteLetters, favoriteName, findFavorite } from '@web/lib/favorites';
import { useReturnFocus } from '@web/lib/return-focus';
import { errorPayloadOf } from '@web/state/connection';
import {
  changeFavorites,
  getFavorite,
  useEditableHosts,
  useHostFavorites,
} from '@web/state/favorite-changes';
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
import { ToggleGroup, ToggleGroupItem } from '@web/ui/toggle-group';
import { HostSelect } from '../hosts/HostSelect';
import { FolderBrowser } from '../new-session/FolderBrowser';
import { ProfileColorDot } from '../new-session/profile-status';
import { FAVORITE_TEXT } from './favorite-colors';
import { FAVORITE_SOLID } from './favorite-swatches';
import { FAVORITE_SYMBOL_SLUGS, FAVORITE_SYMBOLS, isFavoriteSymbol } from './favorite-symbols';
import { FavoriteIcon } from './FavoriteIcon';
import { favoritesTabStop } from './FavoritesToolbar';
import { useFavoriteT } from './i18n-lazy';

/** Value of the profile choice "Default profile" (no profile id looks like it). */
const DEFAULT_PROFILE = 'default';

type Mark = 'symbol' | 'letters';

/** The first color no favorite of the computer has yet (a new favorite is told apart at once). */
function unusedColor(favorites: Favorites): ProfileColor {
  const free = PROFILE_COLORS.filter((color) => favorites.every((favorite) => favorite.color !== color));
  // Slate looks like the plain folder symbol: last.
  return free.find((color) => color !== 'slate') ?? free[0] ?? 'blue';
}

/**
 * "Remember as favorite" / "Edit favorite" (WP-119, ADR-258): folder, short name, symbol or letters,
 * color and profile of one favorite – a lazy chunk, mounted by the NavigationLayer for the shell request
 * `favorite.edit`. `path` of a known favorite edits it; any other path (or none) makes a new one. It is
 * saved in the settings of its computer; a refusal shows in the dialog (ADR-126). Modal: it may also
 * open above "New session".
 */
export function FavoriteDialog({
  hostId: initialHostId,
  path,
  onClose,
}: {
  hostId: HostId;
  path: string | null;
  onClose: () => void;
}) {
  const ft = useFavoriteT();
  const { tError } = useI18n();
  const id = useId();
  const labels = useHostLabels();
  const editable = useEditableHosts();
  // The favorite as it was when the dialog opened: another window may change the list meanwhile.
  const [original] = useState<Favorite | null>(() =>
    path === null ? null : getFavorite(initialHostId, path),
  );
  const [hostId, setHostId] = useState<HostId>(() =>
    path !== null || editable.includes(initialHostId) ? initialHostId : (editable[0] ?? initialHostId),
  );
  const favorites = useHostFavorites(hostId);
  const rules = useHostPaths(hostId);
  const hostState = useHostState(hostId);
  const [folder, setFolder] = useState(original?.path ?? path ?? '');
  /** A path as a session or the folder browser gave it: kept exactly (only typed text is trimmed). */
  const [given, setGiven] = useState(folder);
  const [name, setName] = useState(original?.name ?? '');
  const [mark, setMark] = useState<Mark>(
    original !== null && favoriteLetters(original.text) !== '' ? 'letters' : 'symbol',
  );
  const [symbol, setSymbol] = useState(original?.symbol ?? DEFAULT_FAVORITE_SYMBOL);
  const [letters, setLetters] = useState(favoriteLetters(original?.text ?? ''));
  const [color, setColor] = useState<ProfileColor>(original?.color ?? unusedColor(favorites));
  const [profileId, setProfileId] = useState<ProfileId | null>(original?.profileId ?? null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const returnFocus = useReturnFocus(true, favoritesTabStop);

  const profiles = hostState?.profiles ?? [];
  const defaultProfile = profiles.find((profile) => profile.id === hostState?.defaultProfileId) ?? null;
  // A profile that is gone means the default one – the same as at the start of a session.
  const knownProfile = profiles.some((profile) => profile.id === profileId) ? profileId : null;
  const cwd = folder === given ? folder : folder.trim();
  const draft: Favorite = {
    path: cwd,
    name: name.trim(),
    symbol,
    text: mark === 'letters' ? favoriteLetters(letters) : '',
    color,
    profileId: knownProfile,
  };
  const other = cwd === '' ? null : findFavorite(favorites, cwd, rules);
  const ownKey = original === null ? null : rules.key(original.path);
  const taken = other !== null && rules.key(other.path) !== ownKey;
  const full = original === null && other === null && favorites.length >= LIMITS.favoritesMax;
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
        setError(errorPayloadOf(caught));
      },
    );
  };
  const save = () => {
    if (pending || cwd === '' || full) return;
    const issue = rules.issue(cwd);
    if (issue !== null) {
      setError(makeError('PATH_REJECTED', { reason: issue }));
      return;
    }
    run(changeFavorites(hostId, (list, paths) => withFavorite(list, draft, paths, original?.path ?? null)));
  };
  const remove = () => {
    if (pending || original === null) return;
    run(changeFavorites(hostId, (list, paths) => withoutFavorite(list, original.path, paths)));
  };
  const onFolder = (value: string) => {
    setFolder(value);
    setError(null);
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
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // The folder is known: the next thing to type is the name.
          if (path === null || nameRef.current === null) return;
          event.preventDefault();
          nameRef.current.focus();
        }}
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>{ft(original === null ? 'titleAdd' : 'titleEdit')}</DialogTitle>
          <DialogDescription>{ft('description')}</DialogDescription>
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
            <FavoriteIcon favorite={draft} size="tile" />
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
                {ft('exists')}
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
                value={mark}
                aria-labelledby={`${id}-mark`}
                data-slot="favorite-mark"
                onValueChange={(next) => {
                  if (next !== 'symbol' && next !== 'letters') return;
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
              </ToggleGroup>
            </div>
            {mark === 'symbol' ? (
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
          </div>

          {profiles.length > 1 ? (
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
              {ft('full', { max: LIMITS.favoritesMax })}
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
                {ft('remove')}
              </Button>
            )}
            <Button variant="ghost" disabled={pending} onClick={onClose}>
              {ft('cancel')}
            </Button>
            <Button type="submit" disabled={pending || cwd === '' || full} data-action="favorite-save">
              {pending ? <Spinner className="size-3" label={ft('saving')} /> : null}
              {ft(pending ? 'saving' : 'save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
