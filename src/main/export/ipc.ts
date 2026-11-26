import { dialog } from 'electron';
import { exportChannels } from '../../export-contracts.ts';
import { projectId, record } from '../validation.ts';
import type { ExportService } from './service.ts';

export function registerExport(service: ExportService, handle: (channel: string, action: (input: unknown) => unknown) => void,
  pickFolder = () => dialog.showOpenDialog({ title: 'Choose output folder', properties: ['openDirectory', 'createDirectory'] })) {
  let picking = false;
  handle(exportChannels.state, (input) => service.state(projectId(input)));
  handle(exportChannels.start, async (input) => {
    const project = projectId(input);
    if (picking) throw new Error('Close the current output folder picker first.');
    const approval = service.approval(project);
    picking = true;
    try {
      const folder = await pickFolder();
      if (!folder.canceled && folder.filePaths[0]) service.enqueue(project, folder.filePaths[0], approval);
    } finally { picking = false; }
  });
  handle(exportChannels.cancel, (input) => {
    const { project, id } = record(input);
    service.cancel(projectId(project), projectId(id));
  });
}
