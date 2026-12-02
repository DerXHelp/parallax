import { ImageUpIcon } from 'lucide-react';
import { useId, useRef } from 'react';
import type { FolderImageProblem } from '@web/lib/folder-image';
import { Button } from '@web/ui/button';
import { Spinner } from '@web/ui/spinner';
import { useFavoriteT } from './i18n-lazy';

/** Types the file chooser offers first (anything else still works through "All files"). */
const ACCEPT = 'image/*,.ico,.svg,.bmp,.avif';

/**
 * The picture of a folder in the dialog (WP-128, ADR-269): "Choose picture…" with a hidden file input;
 * a drop or a paste anywhere in the dialog does the same (the dialog takes them). The preview is the
 * dialog's own (it shows the whole look).
 */
export function FavoriteImagePicker({
  hasImage,
  busy,
  problem,
  onFile,
}: {
  hasImage: boolean;
  busy: boolean;
  problem: FolderImageProblem | null;
  onFile: (file: File) => void;
}) {
  const ft = useFavoriteT();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5" data-slot="favorite-image">
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-describedby={`${id}-hint`}
          data-action="favorite-image-choose"
          onClick={() => {
            input.current?.click();
          }}
        >
          {busy ? <Spinner className="size-3" label={ft('imageReading')} /> : <ImageUpIcon aria-hidden />}
          {ft(hasImage ? 'imageReplace' : 'imageChoose')}
        </Button>
        <input
          ref={input}
          id={`${id}-file`}
          name="favorite-image"
          type="file"
          accept={ACCEPT}
          hidden
          tabIndex={-1}
          aria-hidden
          data-slot="favorite-image-input"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) onFile(file);
          }}
        />
      </div>
      <p id={`${id}-hint`} className="text-muted-foreground text-2xs">
        {ft('imageHint')}
      </p>
      {problem === null ? null : (
        <p role="alert" data-slot="favorite-image-problem" className="text-destructive text-2xs">
          {ft(problem === 'decode' ? 'imageUnreadable' : 'imageTooLarge')}
        </p>
      )}
    </div>
  );
}
