import type { ImportLanguage } from './content-contracts.ts';
import type { Brief, Project } from './contracts.ts';

export const sections = ['hook', 'body', 'close'] as const;
export type Section = (typeof sections)[number];

export interface Source {
  url: string;
  title: string;
  published: string | null;
  excerpt: string;
  publisher: string;
  kind: 'official' | 'publication' | 'community' | 'user-link';
}

export interface Claim {
  text: string;
  sourceUrl: string;
  status: 'source-reported' | 'unverified' | 'rumor or speculation' | 'user-verified';
}

export interface ResearchRequest {
  projectId: string | null;
  query: string;
  category: Brief['category'] | null;
  urls: string[];
}

export interface DeepResearchImport {
  projectId: string | null;
  query: string;
  text: string;
  format: 'text' | 'markdown';
  urls: string[];
  confirmed: boolean;
}

export interface DeepResearchProvenance {
  provider: 'gemini-deep-research';
  method: 'manual-browser-import';
  importedAt: number;
  format: 'text' | 'markdown';
  text: string;
}

export interface ResearchReport {
  deepResearch?: DeepResearchProvenance;
  id: string;
  query: string;
  created: number;
  notes: string[];
  sources: Source[];
  claims: Claim[];
  pipeline?: number;
  diagnostics?: SourceDiagnostic[];
  analysis?: { text: string; sources: string[] }[];
}

export interface SourceDiagnostic {
  url: string;
  finalUrl?: string;
  outcome: 'used' | 'discovered' | 'rejected';
  detail: string;
}

export interface Topic {
  id: string;
  title: string;
  category: Brief['category'];
  summary: string;
  published: string | null;
  sources: Source[];
  signal: string | null;
}

export interface Topics {
  items: Topic[];
  checked: number | null;
  notes: string[];
}

export interface ScriptContent {
  narration: Record<Section, string>;
  onScreen: string;
  publicationHeadline?: string;
  citations: Record<Section, string[]>;
}

export interface ScriptVersion extends ScriptContent {
  revision: number;
  state: 'draft' | 'approved' | 'rejected';
  origin: 'manual' | 'gemini' | 'review' | 'restore' | 'import';
  imported?: { id: string; language: ImportLanguage; verbatim?: string; reviewedRevision?: number };
  created: number;
}

export interface NarrationEstimate {
  wordsPerMinute: number;
  samples: number;
  basis: 'project' | 'compatible' | 'fallback';
  measured: { revision: number; duration: number; voice: string } | null;
}

export interface ScriptState {
  timing: NarrationEstimate;
  versions: ScriptVersion[];
  sources: Source[];
}

export type ProposedAction =
  | { name: 'research'; query: string; category: Brief['category'] | null; urls: string[] }
  | { name: 'create_project'; brief: Brief }
  | { name: 'draft_script'; instruction: string; section: Section | null; researchId?: string }
  | { name: 'generate_voice'; projectId: string; scriptRevision: number; rate: number; forceReview: boolean }
  | { name: 'plan_footage'; projectId: string }
  | { name: 'view_research'; researchId: string };

export interface ActionInfo {
  proposal: ProposedAction;
  result: string | null;
  targetProject?: string;
  research?: Pick<ResearchReport, 'id' | 'query' | 'sources' | 'analysis'> & { projectTitle?: string };
}

export interface ResearchApi {
  topics(refresh: boolean): Promise<Topics>;
  fromTopic(id: string): Promise<Project>;
  reports(projectId: string | null): Promise<ResearchReport[]>;
  approvedClaims(project: string): Promise<{ revision: number; claims: { id: string; text: string; query: string }[] } | null>;
  researchApprovedClaim(input: { project: string; revision: number; claim: string; urls: string[] }): Promise<ResearchReport>;
  research(request: ResearchRequest): Promise<ResearchReport>;
  importDeepResearch(input: DeepResearchImport): Promise<ResearchReport>;
  retryResearch(id: string): Promise<ResearchReport>;
  analyzeReport(id: string): Promise<ResearchReport>;
  verifyClaim(input: { id: string; index: number; verified: boolean }): Promise<ResearchReport>;
  scripts(projectId: string): Promise<ScriptState>;
  saveScript(input: { projectId: string; revision: number; content: ScriptContent }): Promise<ScriptVersion>;
  reviewScript(input: { projectId: string; revision: number; decision: 'approved' | 'rejected' }): Promise<ScriptVersion>;
  restoreScript(input: { projectId: string; revision: number; sourceRevision: number }): Promise<ScriptVersion>;
  generateScript(input: { projectId: string; revision: number; instruction: string; section: Section | null; content?: ScriptContent; confirmed?: boolean }): Promise<ScriptVersion>;
  runAction(input: { conversationId: string; messageId: number }): Promise<{ result: string; project?: Project }>;
}

export const researchChannels = {
  topics: 'research:topics', fromTopic: 'research:topic-project', reports: 'research:reports',
  approvedClaims: 'research:approved-claims', researchApprovedClaim: 'research:approved-claim-search',
  importDeepResearch: 'research:import-deep-research',
  research: 'research:run', retryResearch: 'research:retry', analyzeReport: 'research:analyze', verifyClaim: 'research:verify-claim', scripts: 'scripts:list', saveScript: 'scripts:save',
  reviewScript: 'scripts:review', restoreScript: 'scripts:restore', generateScript: 'scripts:generate',
  runAction: 'research:run-action',
} as const satisfies Record<keyof ResearchApi, string>;

export function wordCount(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

export function estimatedSeconds(text: string, wordsPerMinute = 126): number {
  return Math.round(wordCount(text) * 60 / wordsPerMinute);
}
