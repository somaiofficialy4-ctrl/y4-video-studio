export const exportChannels = {
  state: 'export:state',
  start: 'export:start',
  cancel: 'export:cancel',
} as const;

export interface ExportJob {
  id: string;
  status: 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  progress: number;
  detail: string;
  output?: string;
}

export interface ExportState {
  blocker?: string;
  busy: boolean;
  job: ExportJob | null;
}

export interface ExportApi {
  state(project: string): Promise<ExportState>;
  start(project: string): Promise<void>;
  cancel(input: { project: string; id: string }): Promise<void>;
}
