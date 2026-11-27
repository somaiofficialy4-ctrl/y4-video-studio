export const providers = ['Google AI Plus', 'Gemini API', 'Gemini TTS', 'Google Flow', 'Pixabay', 'Pexels', 'Google Drive', 'Muuse Neural'] as const;
export type Provider = typeof providers[number];
export interface ProviderSettings {
  plan: string; start: string; expiry: string; renew: string; balance: number | null; unit: string;
  daily: number | null; monthly: number | null; enabled: boolean;
}
export interface ProviderReport {
  provider: Provider; settings: ProviderSettings; updated?: number; daily: number | null; monthly: number | null;
  usageUnit: string; detail: string; warnings: string[];
}
export interface DriveAccount {
  id: string; label: string; used?: number; limit?: number; observed?: number;
}
export interface BackupSchedule { hours: number; folder: string; includeMedia: boolean; cloud?: string; last?: number; next?: number; error?: string }
export interface OperationsState {
  configured: boolean; secure: boolean; accounts: DriveAccount[]; active?: string;
  transfers: { id: string; name: string; status: string; remote?: string; bytes: number; detail: string }[];
  cloudBackups: { id: string; name: string; bytes: number }[];
  working?: { detail: string; completed?: number; total?: number; speed?: number; remaining?: number };
  archive?: string; restored?: string; secondary: boolean; workspace?: string; schedule?: BackupSchedule;
  publications: { id: string; project: string; label: string; kind: 'video' | 'thumbnail' | 'package' }[];
  providers: ProviderReport[];
  limits: { geminiDaily: number; geminiMinute: number; flowDaily: number; flowMonthly: number; flowBalance: number | null };
}
export type RestoreResult =
  | { status: 'cancelled'; state: OperationsState }
  | { status: 'restored'; workspace: string; state: OperationsState };
export const operationChannels = {
  state: 'operations:state', setup: 'operations:setup', connect: 'operations:connect', disconnect: 'operations:disconnect',
  select: 'operations:select', quota: 'operations:quota', backup: 'operations:backup', restore: 'operations:restore',
  schedule: 'operations:schedule', upload: 'operations:upload', retry: 'operations:retry', download: 'operations:download',
  cancel: 'operations:cancel', openRestore: 'operations:open-restore', original: 'operations:original',
  provider: 'operations:provider', flow: 'operations:flow', gemini: 'operations:gemini',
} as const;
export interface OperationsApi {
  state(): Promise<OperationsState>;
  setup(): Promise<OperationsState>;
  connect(): Promise<OperationsState>;
  disconnect(input: { confirmed: boolean; revoke: boolean }): Promise<OperationsState>;
  select(id: string): Promise<OperationsState>;
  quota(): Promise<OperationsState>;
  backup(input: { includeMedia: boolean; encrypt?: boolean }): Promise<OperationsState>;
  restore(input: { confirmed: boolean }): Promise<RestoreResult>;
  schedule(input: { hours: number; includeMedia: boolean; cloud: boolean; confirmed: boolean; account?: string }): Promise<OperationsState>;
  upload(input: { item: string; confirmed: boolean }): Promise<OperationsState>;
  retry(input: { id: string; confirmed: boolean; separate?: boolean }): Promise<OperationsState>;
  download(input: { id: string; confirmed: boolean }): Promise<RestoreResult>;
  cancel(): Promise<void>;
  openRestore(input: { confirmed: boolean }): Promise<void>;
  original(input: { confirmed: boolean }): Promise<void>;
  provider(input: { provider: Provider; settings: ProviderSettings }): Promise<OperationsState>;
  flow(input: { balance?: number | null; daily: number; monthly: number }): Promise<OperationsState>;
  gemini(input: { daily: number; minute: number }): Promise<OperationsState>;
}
