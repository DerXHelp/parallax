import { createContext, useContext, type ComponentType } from 'react';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import type { BlobRef } from '@shared/model';

/**
 * Values the TranscriptView computes once and every row may need. They change rarely (model
 * switch, profile), so a change re-rendering the rows is fine; per-item data always comes from
 * `useItem` (architecture §2.3g).
 */
export interface TranscriptSettings {
  /** Costs only for API-key profiles (B "Kosten nur bei API-Key-Profilen"): `apiKeySource ≠ 'none'`. */
  showCost: boolean;
  /** Row component for nested items (Agent card children) – avoids an import cycle. */
  Row: ComponentType<{ sessionKey: string; itemId: string; nested?: boolean }>;
  /**
   * WP-69: a read-only transcript (the subagent panel): no actions that act on the session (Stop,
   * "Background") – its items are a copy from the agent's transcript file.
   */
  readOnly?: boolean;
}

export const TranscriptSettingsContext = createContext<TranscriptSettings | null>(null);

export function useTranscriptSettings(): TranscriptSettings | null {
  return useContext(TranscriptSettingsContext);
}

/**
 * WP-159 (ADR-312): "questions in text" are on for the shown session (host feature and setting,
 * `state/text-questions.ts`) – set once by the TranscriptView, so the rows do not each watch the host.
 * False outside it (subagent panel, playground): no marks, no passages.
 */
export const TextQuestionsContext = createContext(false);

/** Message UUIDs still in `detail.queue` (B "Gequeuete Nachrichten" – shown grey until taken over). */
export const QueuedIdsContext = createContext<ReadonlySet<string>>(new Set());

/**
 * Opens a blob image in the transcript's lightbox; `trigger` gets the focus back afterwards.
 * WP-63: with `gallery` (containing `image`) the lightbox steps through all its images.
 */
export type OpenImage = (image: BlobRef, trigger: HTMLElement, gallery?: readonly BlobRef[]) => void;

/**
 * The TranscriptView's single lightbox (`components/ImageViewer.tsx`): it lives outside the
 * virtualized rows, so it stays open when the row of its thumbnail scrolls away and unmounts
 * (following new output). Null outside a TranscriptView – a thumbnail then has its own lightbox.
 */
export const ImageViewerContext = createContext<OpenImage | null>(null);

/**
 * WP-80: the computer of the shown session – blob images load from it (`blobSource(id, hostId)`,
 * forwarding route for another computer). TranscriptView and SubagentPanel set it; this computer
 * outside them.
 */
export const BlobHostContext = createContext<HostId>(LOCAL_HOST_ID);
