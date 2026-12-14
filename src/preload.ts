import { queueChannels, type PublishingQueueApi } from './publishing-queue.ts';
import { growthChannels, type GrowthApi } from './growth-contracts.ts';
import { operationChannels, type OperationsApi } from './operations-contracts.ts';
import { phase9Channels, type Phase9Api } from './publishing-contracts.ts';
import { exportChannels, type ExportApi } from './export-contracts.ts';
import { directorChannels, type DirectorApi } from './director-contracts.ts';
import { contentChannels, type ContentApi } from './content-contracts.ts';
import { timelineChannels, type TimelineApi } from './timeline/contracts.ts';
import { designChannels, type DesignApi } from './design/contracts.ts';
import { flowChannels, type FlowApi } from './flow-contracts.ts';
import { mediaChannels } from './media-contracts.ts';
import type { MediaApi } from './media-contracts.ts';
import { voiceChannels } from './voice-contracts.ts';
import type { VoiceApi } from './voice-contracts.ts';
import { researchChannels } from './research-contracts.ts';
import type { ResearchApi } from './research-contracts.ts';
import { aiChannels } from "./ai-contracts.ts";
import type { AiApi } from "./ai-contracts.ts";
import { contextBridge, ipcRenderer } from 'electron';
import { channels } from './contracts.ts';
import type { StudioApi } from './contracts.ts';

const api: StudioApi = {
  list: () => ipcRenderer.invoke(channels.list),
  workflows: () => ipcRenderer.invoke(channels.workflows),
  saveWorkflow: (id, state) => ipcRenderer.invoke(channels.saveWorkflow, { id, state }),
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

const research: ResearchApi = {
  approvedClaims: (project) => ipcRenderer.invoke(researchChannels.approvedClaims, project),
  researchApprovedClaim: (input) => ipcRenderer.invoke(researchChannels.researchApprovedClaim, input),
  topics: (refresh) => ipcRenderer.invoke(researchChannels.topics, refresh),
  fromTopic: (id) => ipcRenderer.invoke(researchChannels.fromTopic, id),
  reports: (id) => ipcRenderer.invoke(researchChannels.reports, id),
  research: (request) => ipcRenderer.invoke(researchChannels.research, request),
  importDeepResearch: (input) => ipcRenderer.invoke(researchChannels.importDeepResearch, input),
  retryResearch: (id) => ipcRenderer.invoke(researchChannels.retryResearch, id),
  analyzeReport: (id) => ipcRenderer.invoke(researchChannels.analyzeReport, id),
  verifyClaim: (input) => ipcRenderer.invoke(researchChannels.verifyClaim, input),
  scripts: (id) => ipcRenderer.invoke(researchChannels.scripts, id),
  saveScript: (input) => ipcRenderer.invoke(researchChannels.saveScript, input),
  reviewScript: (input) => ipcRenderer.invoke(researchChannels.reviewScript, input),
  restoreScript: (input) => ipcRenderer.invoke(researchChannels.restoreScript, input),
  generateScript: (input) => ipcRenderer.invoke(researchChannels.generateScript, input),
  runAction: (input) => ipcRenderer.invoke(researchChannels.runAction, input),
};

contextBridge.exposeInMainWorld('studioResearch', research);

const voice: VoiceApi = {
  state: (project) => ipcRenderer.invoke(voiceChannels.state, project),
  check: () => ipcRenderer.invoke(voiceChannels.check),
  dictionary: () => ipcRenderer.invoke(voiceChannels.dictionary),
  savePronunciation: (input) => ipcRenderer.invoke(voiceChannels.savePronunciation, input),
  removePronunciation: (term) => ipcRenderer.invoke(voiceChannels.removePronunciation, term),
  preferences: (input) => ipcRenderer.invoke(voiceChannels.preferences, input),
  rate: (input) => ipcRenderer.invoke(voiceChannels.rate, input),
  adjust: (input) => ipcRenderer.invoke(voiceChannels.adjust, input),
  generate: (input) => ipcRenderer.invoke(voiceChannels.generate, input),
  sample: (input) => ipcRenderer.invoke(voiceChannels.sample, input),
  sampleAudio: (input) => ipcRenderer.invoke(voiceChannels.sampleAudio, input),
  reviewSample: (input) => ipcRenderer.invoke(voiceChannels.reviewSample, input),
  cancel: (project) => ipcRenderer.invoke(voiceChannels.cancel, project),
  review: (input) => ipcRenderer.invoke(voiceChannels.review, input),
  audio: (input) => ipcRenderer.invoke(voiceChannels.audio, input),
  saveAudio: (input) => ipcRenderer.invoke(voiceChannels.saveAudio, input),
};
contextBridge.exposeInMainWorld('studioVoice', voice);

const media: MediaApi = {
  state: (id) => ipcRenderer.invoke(mediaChannels.state, id),
  plan: (id) => ipcRenderer.invoke(mediaChannels.plan, id),
  findAll: (input) => ipcRenderer.invoke(mediaChannels.findAll, input),
  reviewBatch: (input) => ipcRenderer.invoke(mediaChannels.reviewBatch, input),
  assign: (input) => ipcRenderer.invoke(mediaChannels.assign, input),
  discover: (project, scene, keywords) => ipcRenderer.invoke(mediaChannels.discover, { project, scene, keywords }),
  progress: (id) => ipcRenderer.invoke(mediaChannels.progress, id),
  providers: () => ipcRenderer.invoke(mediaChannels.providers),
  saveProviderKey: (provider, replace) => ipcRenderer.invoke(mediaChannels.saveProviderKey, { provider, replace }),
  removeProviderKey: (provider) => ipcRenderer.invoke(mediaChannels.removeProviderKey, provider),
  testProvider: (provider) => ipcRenderer.invoke(mediaChannels.testProvider, provider),
  providerLink: (provider) => ipcRenderer.invoke(mediaChannels.providerLink, provider),
  importVideo: (input) => ipcRenderer.invoke(mediaChannels.importVideo, input),
  download: (input) => ipcRenderer.invoke(mediaChannels.download, input),
  record: (input) => ipcRenderer.invoke(mediaChannels.record, input),
  cancelRecording: (project) => ipcRenderer.invoke(mediaChannels.cancelRecording, project),
  review: (input) => ipcRenderer.invoke(mediaChannels.review, input),
};
contextBridge.exposeInMainWorld('studioMedia', media);


const flow: FlowApi = {
  exportSource: (input) => ipcRenderer.invoke(flowChannels.exportSource, input),
  state: (project) => ipcRenderer.invoke(flowChannels.state, project),
  credits: () => ipcRenderer.invoke(flowChannels.credits),
  configure: (input) => ipcRenderer.invoke(flowChannels.configure, input),
  prepare: (input) => ipcRenderer.invoke(flowChannels.prepare, input),
  approve: (input) => ipcRenderer.invoke(flowChannels.approve, input),
  open: (input) => ipcRenderer.invoke(flowChannels.open, input),
  settle: (input) => ipcRenderer.invoke(flowChannels.settle, input),
  importMedia: (input) => ipcRenderer.invoke(flowChannels.importMedia, input),
};
contextBridge.exposeInMainWorld('studioFlow', flow);


const design: DesignApi = {
  importedFonts: () => ipcRenderer.invoke(designChannels.importedFonts),
  importFont: (input) => ipcRenderer.invoke(designChannels.importFont, input),
  gallery: () => ipcRenderer.invoke(designChannels.gallery),
  setFavorite: (input) => ipcRenderer.invoke(designChannels.setFavorite, input),
  state: (project) => ipcRenderer.invoke(designChannels.state, project),
  save: (input) => ipcRenderer.invoke(designChannels.save, input),
  approve: (input) => ipcRenderer.invoke(designChannels.approve, input),
  importLogo: (input) => ipcRenderer.invoke(designChannels.importLogo, input),
  saveAnalysisProxy: (input) => ipcRenderer.invoke(designChannels.saveAnalysisProxy, input),
  renderProductionReview: (input) => ipcRenderer.invoke(designChannels.renderProductionReview, input),
  renderHyperFramesPreview: (input) => ipcRenderer.invoke(designChannels.renderHyperFramesPreview, input),
  cancelRender: () => ipcRenderer.invoke(designChannels.cancelRender),
  renderProof: (input) => ipcRenderer.invoke(designChannels.renderProof, input),
};
contextBridge.exposeInMainWorld('studioDesign', design);


const timeline: TimelineApi = {
  state: (project) => ipcRenderer.invoke(timelineChannels.state, project),
  change: (input) => ipcRenderer.invoke(timelineChannels.change, input),
};
contextBridge.exposeInMainWorld('studioTimeline', timeline);

const content: ContentApi = {
  preview: (project) => ipcRenderer.invoke(contentChannels.preview, project),
  enablePreview: (input) => ipcRenderer.invoke(contentChannels.enablePreview, input),
  searchClaim: (input) => ipcRenderer.invoke(contentChannels.searchClaim, input),
  addClaimSource: (input) => ipcRenderer.invoke(contentChannels.addClaimSource, input),
  markClaim: (input) => ipcRenderer.invoke(contentChannels.markClaim, input),
  state: (project) => ipcRenderer.invoke(contentChannels.state, project),
  source: (input) => ipcRenderer.invoke(contentChannels.source, input),
  saveSource: (input) => ipcRenderer.invoke(contentChannels.saveSource, input),
  draft: (input) => ipcRenderer.invoke(contentChannels.draft, input),
  transform: (input) => ipcRenderer.invoke(contentChannels.transform, input),
  review: (input) => ipcRenderer.invoke(contentChannels.review, input),
};
contextBridge.exposeInMainWorld('studioContent', content);

const director: DirectorApi = {
  attachEditorialEvidence: (input) => ipcRenderer.invoke(directorChannels.attachEditorialEvidence, input),
  state: (project) => ipcRenderer.invoke(directorChannels.state, project),
  propose: (input) => ipcRenderer.invoke(directorChannels.propose, input),
  change: (input) => ipcRenderer.invoke(directorChannels.change, input),
  generateVoice: (input) => ipcRenderer.invoke(directorChannels.generateVoice, input),
  feedback: (input) => ipcRenderer.invoke(directorChannels.feedback, input),
};
contextBridge.exposeInMainWorld('studioDirector', director);

const exportApi: ExportApi = {
  state: (project) => ipcRenderer.invoke(exportChannels.state, project),
  start: (project) => ipcRenderer.invoke(exportChannels.start, project),
  cancel: (input) => ipcRenderer.invoke(exportChannels.cancel, input),
};
contextBridge.exposeInMainWorld('studioExport', exportApi);

const phase9: Phase9Api = {
  thumbnail: (input) => ipcRenderer.invoke(phase9Channels.thumbnail, input),
  thumbnailSave: (input) => ipcRenderer.invoke(phase9Channels.thumbnailSave, input),
  thumbnailHead: (input) => ipcRenderer.invoke(phase9Channels.thumbnailHead, input),
  thumbnailRender: (input) => ipcRenderer.invoke(phase9Channels.thumbnailRender, input),
  thumbnailApprove: (input) => ipcRenderer.invoke(phase9Channels.thumbnailApprove, input),
  thumbnailAsset: (input) => ipcRenderer.invoke(phase9Channels.thumbnailAsset, input),
  thumbnailFavorite: (input) => ipcRenderer.invoke(phase9Channels.thumbnailFavorite, input),
  publishing: (input) => ipcRenderer.invoke(phase9Channels.publishing, input),
  publishingSave: (input) => ipcRenderer.invoke(phase9Channels.publishingSave, input),
  publishingSuggest: (input) => ipcRenderer.invoke(phase9Channels.publishingSuggest, input),
  publishingApprove: (input) => ipcRenderer.invoke(phase9Channels.publishingApprove, input),
  publishingExport: (input) => ipcRenderer.invoke(phase9Channels.publishingExport, input),
  publishingRecord: (input) => ipcRenderer.invoke(phase9Channels.publishingRecord, input),
  openPackage: (input) => ipcRenderer.invoke(phase9Channels.openPackage, input),
  copyText: (input) => ipcRenderer.invoke(phase9Channels.copyText, input),
  cancel: (input) => ipcRenderer.invoke(phase9Channels.cancel, input),
};
contextBridge.exposeInMainWorld('studioPhase9', phase9);

const operations: OperationsApi = {
  state: () => ipcRenderer.invoke(operationChannels.state),
  setup: () => ipcRenderer.invoke(operationChannels.setup),
  connect: () => ipcRenderer.invoke(operationChannels.connect),
  disconnect: (input) => ipcRenderer.invoke(operationChannels.disconnect, input),
  select: (input) => ipcRenderer.invoke(operationChannels.select, input),
  quota: () => ipcRenderer.invoke(operationChannels.quota),
  backup: (input) => ipcRenderer.invoke(operationChannels.backup, input),
  restore: (input) => ipcRenderer.invoke(operationChannels.restore, input),
  schedule: (input) => ipcRenderer.invoke(operationChannels.schedule, input),
  upload: (input) => ipcRenderer.invoke(operationChannels.upload, input),
  retry: (input) => ipcRenderer.invoke(operationChannels.retry, input),
  download: (input) => ipcRenderer.invoke(operationChannels.download, input),
  cancel: () => ipcRenderer.invoke(operationChannels.cancel),
  openRestore: (input) => ipcRenderer.invoke(operationChannels.openRestore, input),
  original: (input) => ipcRenderer.invoke(operationChannels.original, input),
  provider: (input) => ipcRenderer.invoke(operationChannels.provider, input),
  flow: (input) => ipcRenderer.invoke(operationChannels.flow, input),
  gemini: (input) => ipcRenderer.invoke(operationChannels.gemini, input),
};
contextBridge.exposeInMainWorld('studioOperations', operations);

const growth: GrowthApi = {
  run(action, input) {
    if (!growthChannels.includes(action)) return Promise.reject(new Error('Unknown analytics action.'));
    return ipcRenderer.invoke('growth:' + action, input);
  },
};
contextBridge.exposeInMainWorld('studioGrowth', growth);

const publishingQueue: PublishingQueueApi = {
  state: (project) => ipcRenderer.invoke(queueChannels.state, project),
  connect: (confirmed) => ipcRenderer.invoke(queueChannels.connect, confirmed),
  disconnect: (confirmed) => ipcRenderer.invoke(queueChannels.disconnect, confirmed),
  enqueue: (input) => ipcRenderer.invoke(queueChannels.enqueue, input),
  change: (input) => ipcRenderer.invoke(queueChannels.change, input),
};
contextBridge.exposeInMainWorld('studioPublishing', publishingQueue);
