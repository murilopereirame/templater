import type { RenderRequest } from '../render/render.schemas.js';

export interface RenderJobData {
  request: RenderRequest;
  /** The key (or `admin`) that queued it: only it and the admin may see it. */
  ownerId: string;
  /**
   * Secret in the job's download link: whoever holds the link can fetch the
   * file without an API key, until it expires. Missing on jobs queued before
   * public links existed.
   */
  downloadToken?: string;
}

export interface RenderJobResult {
  /** Key on the results disk. */
  key: string;
  filename: string;
  contentType: string;
  size: number;
  expiresAt: string;
}

export interface CleanupJobData {
  token: string;
  key?: string;
}

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface JobView {
  jobId: string;
  /** @deprecated The same value as `jobId`, kept for older clients. */
  token: string;
  status: JobStatus;
  /** Jobs ahead of this one (queued only). */
  position?: number;
  /** Estimated seconds until the file is ready (queued and processing). */
  etaSeconds?: number;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  result?: {
    downloadUrl: string;
    filename: string;
    contentType: string;
    size: number;
    expiresAt: string;
  };
}
