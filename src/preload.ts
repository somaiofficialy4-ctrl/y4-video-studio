import { aiChannels } from "./ai-contracts.ts";
import type { AiApi } from "./ai-contracts.ts";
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

const ai: AiApi = {
  geminiStatus: () => ipcRenderer.invoke(aiChannels.geminiStatus),
  replaceKey: () => ipcRenderer.invoke(aiChannels.replaceKey),
  removeKey: () => ipcRenderer.invoke(aiChannels.removeKey),
  configure: (config) => ipcRenderer.invoke(aiChannels.configure, config),
  testConnection: () => ipcRenderer.invoke(aiChannels.testConnection),
  conversations: () => ipcRenderer.invoke(aiChannels.conversations),
  newConversation: (input) => ipcRenderer.invoke(aiChannels.newConversation, input),
  chat: (id) => ipcRenderer.invoke(aiChannels.chat, id),
  olderMessages: (input) => ipcRenderer.invoke(aiChannels.olderMessages, input),
  send: (input) => ipcRenderer.invoke(aiChannels.send, input),
  retry: (id) => ipcRenderer.invoke(aiChannels.retry, id),
  stop: (id) => ipcRenderer.invoke(aiChannels.stop, id),
  memories: () => ipcRenderer.invoke(aiChannels.memories),
  saveMemory: (memory) => ipcRenderer.invoke(aiChannels.saveMemory, memory),
  deleteMemory: (id) => ipcRenderer.invoke(aiChannels.deleteMemory, id),
  usage: () => ipcRenderer.invoke(aiChannels.usage),
  copy: (text) => ipcRenderer.invoke(aiChannels.copy, text),
};

contextBridge.exposeInMainWorld('studioAi', ai);
