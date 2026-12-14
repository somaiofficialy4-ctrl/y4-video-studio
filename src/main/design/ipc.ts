import { validateTypography } from '../../typography/settings.ts';
import { templateId } from './gallery.ts';
import { dialog } from 'electron';
import { designChannels, type DesignSettings } from '../../design/contracts.ts';
import { fonts, styleRanges, type DesignStyle } from '../../design/style.ts';
import { projectId, record } from '../validation.ts';
import type { DesignService } from './service.ts';

function revisionNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Reload the saved design.');
  return value;
}

function color(value: unknown) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Choose a valid six-digit brand color.');
  return value.toUpperCase();
}

function style(input: unknown): DesignStyle {
  const value = record(input);
  function number(key: keyof typeof styleRanges) {
    const { min, max } = styleRanges[key];
    const amount = value[key];
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < min || amount > max) {
      throw new Error(`Enter a valid value for ${styleRanges[key].label.toLowerCase()}.`);
    }
    return amount;
  }
  const font = value.font;
  const { radius, graphics, background } = value;
  if (typeof font !== 'string' || !Object.hasOwn(fonts, font) ||
    (radius !== null && (typeof radius !== 'number' || !Number.isInteger(radius) || radius < 0 || radius > 80)) ||
    typeof graphics !== 'boolean' || (background !== 'white' && background !== 'gradient')) throw new Error('Choose valid template styling.');
  return {
    font: font as DesignStyle['font'], radius, graphics, background,
    textSize: number('textSize'), frameSize: number('frameSize'), focusX: number('focusX'), focusY: number('focusY'),
    cameraZoom: number('cameraZoom'),
  };
}

function settings(input: unknown, imported: (id: string) => boolean): DesignSettings {
  const { template, transition, motion, logoPosition, accent, gradient, style: custom, typography } = record(input);
  if ((transition !== 'slide' && transition !== 'wipe' && transition !== 'fade') ||
    (typeof motion !== 'number' || !Number.isInteger(motion) || motion < 0 || motion > 100) ||
    (logoPosition !== 'left' && logoPosition !== 'right')) throw new Error('Choose valid design settings.');
  return { template: template === 'automatic' ? template : templateId(template), motion, transition, accent: color(accent),
    gradient: color(gradient), logoPosition, ...(typography === undefined ? {} : { typography: validateTypography(typography, imported) }), ...(custom === undefined ? {} : { style: style(custom) }) };
}

export function registerDesign(design: DesignService, handle: (channel: string, action: (value: unknown) => unknown) => void,
  pickLogo = () => dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Logo', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] }),
  pickFont = () => dialog.showOpenDialog({ properties: ['openFile'], filters: [
    { name: 'Font', extensions: ['ttf', 'otf', 'woff', 'woff2'] },
  ] })) {
  const knownFont = (id: string) => !!design.typographyFonts?.get(id);
  handle(designChannels.importedFonts, () => design.typographyFonts?.list() ?? []);
  let pickingFont = false;
  handle(designChannels.importFont, async (input) => {
    if (record(input).authorized !== true) throw new Error('Confirm that you have permission to use this font.');
    if (!design.typographyFonts || pickingFont) throw new Error('The font picker is unavailable.');
    pickingFont = true;
    try {
      const file = await pickFont();
      return file.canceled || !file.filePaths[0] ? null : await design.typographyFonts.import(file.filePaths[0]);
    } finally { pickingFont = false; }
  });
  handle(designChannels.gallery, () => design.gallery());
  handle(designChannels.setFavorite, (input) => {
    const { id, favorite } = record(input);
    if (typeof favorite !== 'boolean') throw new Error('Choose whether to save the template to favorites.');
    return design.favorite(templateId(id), favorite);
  });
  handle(designChannels.state, (input) => design.state(projectId(input)));
  handle(designChannels.save, (input) => {
    const request = record(input);
    return design.save(projectId(request.project), revisionNumber(request.revision), settings(request.settings, knownFont));
  });
  handle(designChannels.approve, (input) => {
    const request = record(input);
    return design.approve(projectId(request.project), revisionNumber(request.revision));
  });
  let picking = false;
  handle(designChannels.importLogo, async (input) => {
    const request = record(input);
    const project = projectId(request.project);
    const revision = revisionNumber(request.revision);
    if (picking) throw new Error('Close the current file picker first.');
    picking = true;
    try {
      const file = await pickLogo();
      return file.canceled || !file.filePaths[0] ? null : await design.importLogo(project, revision, file.filePaths[0]);
    } finally { picking = false; }
  });
  let savingProxy = false;
  handle(designChannels.saveAnalysisProxy, async (input) => {
    const request = record(input);
    const project = projectId(request.project);
    const revision = revisionNumber(request.revision);
    const format = request.format;
    if (format !== 'landscape' && format !== 'portrait') {
      throw new Error('Choose a supported video orientation.');
    }
    if (request.confirmed !== true ||
        typeof request.reviewUrl !== 'string' ||
        request.reviewUrl.length > 200) {
      throw new Error('Confirm the current review proxy first.');
    }
    if (savingProxy) throw new Error('Close the current save dialog.');
    savingProxy = true;
    try {
      const result = await dialog.showSaveDialog({
        defaultPath: `y4-analysis-${format}.mp4`,
        filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
      });
      if (result.canceled || !result.filePath) return false;
      return await design.saveAnalysisProxy(
        project, revision, format, request.reviewUrl, result.filePath);
    } finally { savingProxy = false; }
  });
  handle(designChannels.cancelRender, () => design.cancelRender());
  handle(designChannels.renderProductionReview, (input) => {
    const { project, revision, format } = record(input);
    if (format !== 'landscape' && format !== 'portrait') throw new Error('Choose a supported video orientation.');
    return design.renderProductionReview(projectId(project), revisionNumber(revision), format);
  });
  handle(designChannels.renderHyperFramesPreview, (input) => {
    const { project, revision, format } = record(input);
    if (format !== 'landscape' && format !== 'portrait') throw new Error('Choose a supported video orientation.');
    return design.renderHyperFramesPreview(projectId(project), revisionNumber(revision), format);
  });
  handle(designChannels.renderProof, (input) => {
    const { project, revision, format, segment } = record(input);
    if (format !== 'landscape' && format !== 'portrait') throw new Error('Choose a supported video orientation.');
    if (segment !== undefined && segment !== 'opening' && segment !== 'outro') throw new Error('Choose opening or outro proof.');
    return design.renderProof(projectId(project), revisionNumber(revision), format, segment);
  });
}
