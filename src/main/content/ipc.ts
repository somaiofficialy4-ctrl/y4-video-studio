import { claimStatuses, contentChannels, importKinds, importLanguages, maxScriptImportLength, transformModes } from '../../content-contracts.ts';
import { bounded, revision } from '../research/actions.ts';
import { publicUrl } from '../research/public-web.ts';
import { projectId, record } from '../validation.ts';
import { ContentService, exactText } from './service.ts';

export function registerContent(content: ContentService, handle: (channel: string, action: (input: unknown) => unknown) => void) {
  function claimRequest(value: unknown) {
    const input = record(value);
    if (typeof input.claim !== 'string' || !/^[0-9a-f]{32}$/.test(input.claim)) throw new Error('Choose a script claim.');
    return { input, project: projectId(input.project), version: revision(input.revision), claim: input.claim };
  }
  handle(contentChannels.preview, (value) => content.preview(projectId(value)));
  handle(contentChannels.enablePreview, (value) => {
    const input = record(value);
    return content.enablePreview(projectId(input.project), revision(input.revision));
  });
  handle(contentChannels.searchClaim, (value) => {
    const { input, project, version, claim } = claimRequest(value);
    return content.searchClaim(project, version, claim, bounded(input.query, 120, 'claim search terms'));
  });
  handle(contentChannels.addClaimSource, (value) => {
    const { input, project, version, claim } = claimRequest(value);
    return content.addClaimSource(project, version, claim, publicUrl(bounded(input.url, 2048, 'source URL')).href,
      bounded(input.title, 160, 'source title'), bounded(input.excerpt, 1200, 'supporting passage'));
  });
  handle(contentChannels.markClaim, (value) => {
    const { input, project, version, claim } = claimRequest(value);
    const status = claimStatuses.find((item) => item === input.status);
    if (!status || typeof input.excluded !== 'boolean' || !Array.isArray(input.supporting) || input.supporting.length > 18) {
      throw new Error('Choose a valid verdict and checked sources.');
    }
    const urls = [...new Set(input.supporting.map((value: unknown) => publicUrl(bounded(value, 2048, 'source URL')).href))];
    if (typeof input.evidenceToken !== 'string' || !/^[0-9a-f]{64}$/.test(input.evidenceToken)) {
      throw new Error('A current claim evidence token is required.');
    }
    return content.markClaim(project, version, claim, status, input.excluded,
      bounded(input.note, 700, 'review note', true), urls, input.evidenceToken);
  });
  handle(contentChannels.state, (value) => content.state(projectId(value)));
  handle(contentChannels.source, (value) => {
    const input = record(value);
    return content.source(projectId(input.project), projectId(input.id));
  });
  handle(contentChannels.saveSource, (value) => {
    const input = record(value);
    const kind = importKinds.find((name) => name === input.kind);
    const language = importLanguages.find((name) => name === input.language);
    const { format } = input;
    if (!kind || !language || (format !== 'text' && format !== 'markdown')) throw new Error('Choose an import type, language and format.');
    if (!Array.isArray(input.links) || input.links.length > 3) throw new Error('Use up to three public source links.');
    const links = [...new Set(input.links.map((url: unknown) => publicUrl(bounded(url, 2048, 'source URL')).href))];
    return content.saveSource(projectId(input.project), { kind, language, format, links, text: exactText(input.text),
      label: bounded(input.label, 160, 'source name'), file: bounded(input.file, 180, 'file name', true) });
  });
  handle(contentChannels.draft, (value) => {
    const input = record(value);
    const language = importLanguages.find((name) => name === input.language);
    if (!language || typeof input.addHook !== 'boolean') throw new Error('Confirm the language and whether to add the hook.');
    if (input.publicationHeadline !== undefined && typeof input.publicationHeadline !== 'string') {
      throw new Error('Enter a plain text publication headline.');
    }
    return content.draft(projectId(input.project), projectId(input.id), revision(input.revision),
      exactText(input.text, maxScriptImportLength), language, input.addHook, input.publicationHeadline);
  });
  handle(contentChannels.transform, (value) => {
    const input = record(value);
    const mode = transformModes.find((name) => name === input.mode);
    if (!mode) throw new Error('Choose a supported AI operation.');
    return content.transform(projectId(input.project), projectId(input.id), mode, exactText(input.text, 16_000), input.confirmed === true);
  });
  handle(contentChannels.review, (value) => {
    const input = record(value);
    const { verdict } = input;
    if (verdict !== 'no-factual-claims' && verdict !== 'verified') throw new Error('Choose a fact review decision.');
    if (!Array.isArray(input.evidence) || input.evidence.length > 24 ||
        (verdict === 'no-factual-claims' && input.evidence.length)) {
      throw new Error('Attach one or more checked claims, or confirm that the narration contains no factual claims.');
    }
    const evidence = input.evidence.map((entry: unknown) => {
      const item = record(entry);
      return { report: projectId(item.report), index: revision(item.index) };
    });
    if (new Set(evidence.map(({ report, index }) => `${report}:${index}`)).size !== evidence.length) {
      throw new Error('Attach each checked claim only once.');
    }
    return content.review(projectId(input.project), revision(input.revision),
      { verdict, evidence, rights: bounded(input.rights, 700, 'rights and attribution note') }, input.confirmed === true);
  });
}
