import { directorChannels, directorSources, type DirectorChange } from '../../director-contracts.ts';
import { projectId, record } from '../validation.ts';
import type { DirectorService } from './service.ts';

function revision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Reload the production plan.');
  return value;
}

export function registerDirector(director: DirectorService, handle: (channel: string, action: (value: unknown) => unknown) => void) {
  handle(directorChannels.attachEditorialEvidence, (input) => {
    const { project, scriptRevision, urls } = record(input);
    if (!Array.isArray(urls) || urls.length > 12 ||
      urls.some((url: unknown) => typeof url !== 'string' || url.length > 2048 || !url.startsWith('https://'))) {
      throw new Error('Choose up to 12 checked project sources.');
    }
    return director.attachEditorialEvidence(projectId(project), revision(scriptRevision), urls as string[]);
  });
  handle(directorChannels.state, (input) => director.state(projectId(input)));
  handle(directorChannels.propose, (input) => {
    const { project, revision: current, source, request, format } = record(input);
    const selected = directorSources.find((item) => item === source);
    if (!selected || typeof request !== 'string' || request.length > 500 || (format !== 'landscape' && format !== 'portrait')) {
      throw new Error('Choose a source and orientation and enter up to 500 characters.');
    }
    return director.propose(projectId(project), revision(current), selected, request, format);
  });
  handle(directorChannels.change, (input) => {
    const { project, revision: current, change, token, format } = record(input);
    const allowed: readonly DirectorChange[] = ['approve', 'pause', 'resume', 'cancel', 'apply', 'review', 'finalize', 'confirm-facts'];
    const selected = allowed.find((item) => item === change);
    if (!selected || (format !== undefined && format !== 'landscape' && format !== 'portrait') ||
      (token !== undefined && (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)))) throw new Error('Choose a valid plan action.');
    return director.change(projectId(project), revision(current), selected, token, format);
  });
  handle(directorChannels.generateVoice, (input) => {
    const { project, revision: current, token } = record(input);
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Review the approved narration request.');
    return director.generateVoice(projectId(project), revision(current), token);
  });
  handle(directorChannels.feedback, (input) => {
    const { project, revision: current, token, accepted } = record(input);
    if (typeof accepted !== 'boolean' || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Choose feedback for the current proposal.');
    return director.feedback(projectId(project), revision(current), token, accepted);
  });
}
