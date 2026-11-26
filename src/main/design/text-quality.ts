import { dimensions, fps, type DesignState, type Format, type QualityFinding } from '../../design/contracts.ts';
import { hyperframesRecipe, remotionRecipe } from '../../design/editorial-recipes.ts';
import { editorialLayout } from '../../design/editorial-visual.ts';
import { projectTemplate } from '../../design/segments.ts';
import { reserveTitle, titleLayout, type TitleBox, type TitleLayout } from '../../typography/layout.ts';

export function titleWarnings(plan: Pick<TitleLayout, 'fit' | 'safe' | 'textSize'>, footage: TitleBox) {
  const { fit, safe } = plan;
  const warnings = [];
  if (fit.width > fit.availableWidth + 1 || fit.height > fit.availableHeight + 1) {
    warnings.push('Estimated headline metrics exceed the available title box. Shorten the approved headline or choose a larger title layout.');
  }
  if (plan.textSize < 38) warnings.push('The fitted headline is below the 38-pixel advisory threshold at full resolution.');
  if (safe.x < footage.x + footage.w && safe.x + safe.w > footage.x &&
      safe.y < footage.y + footage.h && safe.y + safe.h > footage.y) {
    warnings.push('The calculated headline area overlaps the footage area. Review framing and choose a layout with more title space.');
  }
  return warnings;
}

export function editorialTextFindings(state: DesignState, format: Format): QualityFinding[] {
  return state.manifest.scenes.flatMap((scene): QualityFinding[] => {
    if (scene.branding) return [];
    const settings = scene.typography ?? state.settings.typography;
    const id = scene.template ?? projectTemplate(state);
    const recipe = remotionRecipe(id) ?? hyperframesRecipe(id);
    if (!settings || !recipe) return [];
    const [x, y, w, h] = recipe[format][1];
    const stage = editorialLayout(recipe, format, state.settings, 1).screen;
    const plan = titleLayout({
      settings, title: state.manifest.title, label: recipe.label, category: recipe.category,
      box: reserveTitle({ x, y, w, h }, stage), ...dimensions[format], scale: 1, motion: 0,
      topic: scene.typographyContext, imported: state.manifest.importedFonts,
      tallFootage: scene.clips[0] ? scene.clips[0].height > scene.clips[0].width : false,
    });
    return titleWarnings(plan, stage).map((detail) => ({
      check: 'text', from: scene.from / fps, to: (scene.from + scene.frames) / fps, detail: `Scene ${scene.index + 1}: ${detail}`,
    }));
  });
}
