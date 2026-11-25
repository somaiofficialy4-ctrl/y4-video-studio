import { useEffect, useState } from 'react';
import { draftPreviewWarning } from '../content-contracts.ts';

export function DraftWarning({ project }: { project: string }) {
  const [activeProject, setActiveProject] = useState('');
  useEffect(() => {
    let current = true;
    if (project) void window.studioContent.preview(project).then((active) => {
      if (current) setActiveProject(active ? project : '');
    }).catch(() => {});
    return () => { current = false; };
  }, [project]);
  return project && activeProject === project ? <p className="draft-preview-warning" role="status">{draftPreviewWarning}</p> : null;
}
