export const categories = ['AI', 'Cybersecurity', 'Technology', 'Software', 'Gaming'] as const;
export const modes = ['Approval', 'Manual', 'Fully Automatic'] as const;

export interface Brief {
  title: string;
  category: (typeof categories)[number];
  notes: string;
}

export interface Project extends Brief {
  id: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface Settings {
  mode: (typeof modes)[number];
  renderConcurrency: 1 | 2;
}

export interface Health {
  platform: string;
  cpu: string;
  logicalCpus: number;
  totalMemory: number;
  freeMemory: number;
  swap: number | null;
  freeStorage: number;
  dependencies: { name: string; version: string | null; requiredLater: boolean }[];
}

export interface StudioApi {
  list(): Promise<Project[]>;
  open(id: string): Promise<Project>;
  create(brief: Brief): Promise<Project>;
  save(project: Pick<Project, 'id' | 'revision'> & Brief): Promise<Project>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  health(): Promise<Health>;
}

export const channels = {
  list: 'projects:list', open: 'projects:open', create: 'projects:create', save: 'projects:save',
  getSettings: 'settings:get', saveSettings: 'settings:save', health: 'system:health',
} as const;
