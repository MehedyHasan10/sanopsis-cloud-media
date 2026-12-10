import type { AssetAccess, AssetDto } from '@cloudmedia/shared';

export interface UploadOptions {
  /** Base folder path ('' / undefined = root). Directory uploads append each file's relative directory. */
  folder?: string;
  access?: AssetAccess;
  tags?: string[];
  uploadPreset?: string;
}

export type UploadStatus = 'queued' | 'uploading' | 'processing' | 'done' | 'error' | 'cancelled' | 'interrupted';

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  /** relative path inside a dropped/selected directory, '' for single files */
  relativePath: string;
  /** Final target folder path (null = root). */
  folder: string | null;
  projectId: string;
  status: UploadStatus;
  /** 0..1 */
  progress: number;
  /** Bytes of the file transferred so far. */
  loaded: number;
  error?: string;
  requestId?: string;
  asset?: AssetDto;
  /** Uploaded through a resumable multipart session (files > 32 MiB). */
  resumable: boolean;
  sessionId?: string;
  startedAt?: number;
  /** The server reused an identical existing asset (duplicate policy REUSE). */
  duplicate?: boolean;
  /** Smoothed transfer speed in bytes/s while uploading. */
  speed?: number;
}

export function isActiveUpload(item: Pick<UploadItem, 'status'>): boolean {
  return item.status === 'queued' || item.status === 'uploading' || item.status === 'processing';
}

export function isFinishedUpload(item: Pick<UploadItem, 'status'>): boolean {
  return item.status === 'done' || item.status === 'error' || item.status === 'cancelled';
}
