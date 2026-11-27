import type { Platform } from './publishing-contracts.ts';

export const visibilities = ['private', 'unlisted', 'public'] as const;
export type Visibility = typeof visibilities[number];
export type UploadStatus = 'scheduled' | 'queued' | 'uploading' | 'uploaded' | 'failed' | 'cancelled' | 'authorization required' | 'needs review';
export interface UploadOptions {
  project: string;
  version: number;
  channel: string;
  scheduledAt: number | null;
  visibility: Visibility;
  madeForKids: boolean;
  synthetic: boolean;
  confirmed: boolean;
}
export interface UploadJob extends Omit<UploadOptions, 'confirmed'> {
  id: string;
  title: string;
  status: UploadStatus;
  created: number;
  updated: number;
  uploaded: number;
  size: number;
  result: string | null;
  detail: string;
}
export interface ManualPlan {
  project: string;
  projectTitle: string;
  platform: Platform;
  title: string;
  account?: string;
  plannedAt?: string;
  url?: string;
}
export interface PublishingQueueApi {
  state(project?: string): Promise<{
    channel?: { id: string; label: string }; secure: boolean; enabled: boolean; jobs: UploadJob[]; plans: ManualPlan[];
  }>;
  connect(confirmed: boolean): Promise<void>;
  disconnect(confirmed: boolean): Promise<void>;
  enqueue(input: UploadOptions): Promise<UploadJob>;
  change(input: { id: string; action: 'cancel' | 'retry'; confirmed: boolean }): Promise<void>;
}
export const queueChannels = {
  state: 'publishing:queue', connect: 'publishing:youtube-connect', disconnect: 'publishing:youtube-disconnect',
  enqueue: 'publishing:enqueue', change: 'publishing:queue-change',
} as const;
