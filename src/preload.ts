import { contextBridge, ipcRenderer } from 'electron';
import { channels } from './contracts.ts';
import type { StudioApi } from './contracts.ts';

const api: StudioApi = {
  list: () => ipcRenderer.invoke(channels.list),
  open: (id) => ipcRenderer.invoke(channels.open, id),
  create: (brief) => ipcRenderer.invoke(channels.create, brief),
  save: (project) => ipcRenderer.invoke(channels.save, project),
  getSettings: () => ipcRenderer.invoke(channels.getSettings),
  saveSettings: (settings) => ipcRenderer.invoke(channels.saveSettings, settings),
  health: () => ipcRenderer.invoke(channels.health),
};

contextBridge.exposeInMainWorld('studio', api);
