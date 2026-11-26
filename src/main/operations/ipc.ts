import { dialog, shell } from 'electron';
import { operationChannels, providers, type Provider, type ProviderSettings } from '../../operations-contracts.ts';
import { projectId, record } from '../validation.ts';
import { promptForKey } from '../credentials.ts';
import { driveId } from './drive.ts';
import type { Operations } from './service.ts';

const quantity = (value: unknown, min: number, max: number) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Enter a whole number between ${min} and ${max}.`);
  return value;
};

const confirm = (value: unknown) => {
  if (record(value).confirmed !== true) throw new Error('Confirm the requested operation first.');
};

function providerSettings(raw: unknown): ProviderSettings {
  const value = record(raw);
  function text(input: unknown, max: number) {
    if (typeof input !== 'string' || input.length > max || /[\x00-\x1f]/.test(input)) throw new Error('Enter valid provider notes.');
    return input.trim();
  }
  function date(input: unknown) {
    const value = text(input, 10);
    if (!value) return value;
    const parsed = new Date(value + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
      throw new Error('Enter a valid date.');
    }
    return value;
  }
  const amount = (number: unknown) => number === null ? null : quantity(number, 0, Number.MAX_SAFE_INTEGER);
  if (typeof value.enabled !== 'boolean') throw new Error('Choose whether to allow this provider.');
  return { plan: text(value.plan, 80), start: date(value.start), expiry: date(value.expiry), renew: date(value.renew),
    balance: amount(value.balance), unit: text(value.unit, 30), daily: amount(value.daily), monthly: amount(value.monthly), enabled: value.enabled };
}

export function registerOperations(service: Operations, handle: (channel: string, action: (input: unknown) => unknown) => void,
  switchWorkspace: (path?: string) => void,
  fixture?: { folder: () => string | undefined; archive: () => string | undefined }) {
  let picking = false;
  const ask = (signal?: AbortSignal) => promptForKey('Backup archive', true, signal);
  async function pick<T>(action: () => Promise<T>) {
    if (picking) throw new Error('Close the current file picker first.');
    picking = true;
    try { return await action(); } finally { picking = false; }
  }
  async function folder(title = 'Choose a local destination') {
    if (fixture) return fixture.folder();
    const selected = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title });
    return selected.canceled ? undefined : selected.filePaths[0];
  }
  async function file(name: string, extension: string) {
    if (fixture) return extension === 'y4archive' ? fixture.archive() : undefined;
    const selected = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name, extensions: [extension] }] });
    return selected.canceled ? undefined : selected.filePaths[0];
  }
  handle(operationChannels.state, () => service.state());
  handle(operationChannels.setup, () => pick(async () => {
    const selected = await file('Google Desktop OAuth client', 'json');
    return selected ? service.setup(selected) : service.state();
  }));
  handle(operationChannels.connect, () => service.connect(async (url) => {
    if (new URL(url).origin !== 'https://accounts.google.com') throw new Error('Invalid authorization host.');
    await shell.openExternal(url);
  }));
  handle(operationChannels.select, (input) => {
    if (!driveId(input)) throw new Error('Select a connected Drive account.');
    return service.select(input);
  });
  handle(operationChannels.disconnect, (input) => {
    confirm(input);
    return service.disconnect(record(input).revoke === true);
  });
  handle(operationChannels.quota, () => service.quota());
  handle(operationChannels.cancel, () => service.cancel());
  handle(operationChannels.backup, (input) => {
    const { includeMedia, encrypt } = record(input);
    return pick(async () => {
      const target = await folder();
      if (!target) return service.state();
      const phrase = encrypt === true ? await ask() : undefined;
      if (encrypt === true && !phrase) return service.state();
      return service.backup(target, includeMedia === true, phrase ?? undefined);
    });
  });
  handle(operationChannels.restore, (input) => {
    confirm(input);
    return pick(async () => {
      const selected = await file('Y4 studio backup', 'y4archive');
      const target = selected && await folder('Choose a folder for the new restored workspace');
      return target && selected ? service.restore(selected, target, ask) : { status: 'cancelled' as const, state: service.state() };
    });
  });
  handle(operationChannels.schedule, (input) => {
    const value = record(input);
    const hours = quantity(value.hours, 0, 168);
    if (hours === 0) return service.schedule(0, undefined, false, false);
    if (hours < 6) throw new Error('Choose a schedule from 6 to 168 hours.');
    if (value.cloud === true) {
      confirm(input);
      if (!driveId(value.account)) throw new Error('Choose the account for the recurring upload.');
    }
    return pick(async () => {
      const target = await folder();
      return target ? service.schedule(hours, target, value.includeMedia === true, value.cloud === true, typeof value.account === 'string' ? value.account : undefined) : service.state();
    });
  });
  handle(operationChannels.upload, (input) => {
    confirm(input);
    const { item } = record(input);
    if (typeof item !== 'string' || item.length > 128) throw new Error('Select a local upload item.');
    return service.upload(item);
  });
  handle(operationChannels.retry, (input) => {
    confirm(input);
    const { id, separate } = record(input);
    return service.retry(projectId(id), separate === true);
  });
  handle(operationChannels.download, (input) => {
    confirm(input);
    const { id } = record(input);
    if (!driveId(id)) throw new Error('Choose a Drive backup.');
    return pick(async () => {
      const target = await folder('Choose a folder for the new restored workspace');
      return target ? service.download(id, target, ask) : { status: 'cancelled' as const, state: service.state() };
    });
  });
  handle(operationChannels.openRestore, (input) => {
    confirm(input);
    const destination = service.restored();
    if (!destination) throw new Error('Restore an archive to a new workspace first.');
    switchWorkspace(destination);
  });
  handle(operationChannels.original, (input) => {
    confirm(input);
    service.returnToOriginal();
    switchWorkspace();
  });
  handle(operationChannels.provider, (input) => {
    const { provider, settings } = record(input);
    if (!providers.includes(provider as Provider)) throw new Error('Choose a supported provider.');
    service.providers.save(provider as Provider, providerSettings(settings));
    return service.state();
  });
  handle(operationChannels.flow, (input) => {
    const { balance, daily, monthly } = record(input);
    service.providers.flowBudget(balance === null || balance === undefined ? balance : quantity(balance, 0, 1000000),
      quantity(daily, 0, 10000), quantity(monthly, 0, 1000000));
    return service.state();
  });
  handle(operationChannels.gemini, (input) => {
    const { daily, minute } = record(input);
    service.providers.gemini(quantity(daily, 1, 100), quantity(minute, 1, 10));
    return service.state();
  });
}
