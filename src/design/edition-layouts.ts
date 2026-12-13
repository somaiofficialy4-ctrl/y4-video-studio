import type { EditorialRecipe } from './editorial-recipes.ts';

type Arrangement = Pick<EditorialRecipe, 'landscape' | 'portrait' | 'motif' | 'frame' | 'reveal' | 'treatment'>;

// Each row pairs footage, headline and chapter artwork in reading order for each canvas.
// Keep the saved ID, gallery name and category-specific chapter motif.
function arrange(motif: Arrangement['motif'], frame: Arrangement['frame'], reveal: Arrangement['reveal'],
  treatment: Arrangement['treatment'], landscape: Arrangement['landscape'], portrait: Arrangement['portrait']): Arrangement {
  return { motif, frame, reveal, treatment, landscape, portrait };
}

export const editionLayouts = new Map<string, Arrangement>([
  ['rm-edition-3d-motion-graphics-18', arrange('stack', 'glass', 'depth', 'technical',
    [[6,12,54,76],[64,55,30,36],[64,12,30,37]], [[9,12,82,39],[8,57,54,33],[66,57,26,33]])],
  ['rm-edition-ai-news-and-updates-6', arrange('index', 'film', 'sweep', 'report',
    [[28,38,66,53],[6,10,88,23],[6,38,18,53]], [[6,11,88,33],[8,62,84,28],[8,48,84,10]])],
  ['rm-edition-ai-product-showcase-18', arrange('focus', 'glass', 'rise', 'quiet',
    [[46,12,48,76],[6,43,36,47],[6,12,36,25]], [[18,10,64,51],[8,66,84,24],[5,16,10,39]])],
  ['rm-edition-breaking-news-4', arrange('signal', 'flat', 'lateral', 'report',
    [[6,12,63,55],[6,71,88,23],[73,12,21,55]], [[6,30,88,36],[8,70,84,22],[6,10,63,16]])],
  ['rm-edition-gaming-news-3', arrange('aperture', 'film', 'depth', 'feature',
    [[6,31,88,60],[6,8,64,20],[74,8,20,20]], [[5,50,90,36],[36,12,56,31],[8,13,24,29]])],
  ['rm-edition-minimalist-professional-9', arrange('folio', 'flat', 'rise', 'quiet',
    [[32,10,62,58],[6,72,88,22],[6,16,21,46]], [[6,10,72,48],[8,65,84,26],[82,13,12,42]])],
  ['rm-edition-minimalist-professional-12', arrange('brackets', 'flat', 'sweep', 'feature',
    [[6,11,44,79],[55,22,39,46],[55,74,39,13]], [[6,45,88,45],[8,12,58,27],[70,12,22,27]])],
  ['rm-edition-software-comparison-2', arrange('compare', 'browser', 'sweep', 'technical',
    [[38,10,56,55],[6,18,28,44],[6,70,88,21]], [[5,12,90,37],[8,73,84,21],[8,53,84,16]])],
  ['rm-edition-animated-infographics-4', arrange('route', 'inset', 'rise', 'report',
    [[6,40,52,51],[6,10,88,25],[62,40,32,51]], [[6,49,88,42],[8,10,84,20],[21,33,58,13]])],
  ['rm-edition-technology-explainers-10', arrange('route', 'browser', 'lateral', 'technical',
    [[35,28,59,63],[6,30,25,58],[6,9,88,15]], [[25,12,69,46],[8,63,84,29],[6,12,15,46]])],
  ['rm-edition-programming-and-development-3', arrange('brackets', 'browser', 'sweep', 'technical',
    [[6,28,63,62],[73,32,21,54],[6,9,88,15]], [[6,29,88,47],[6,9,88,18],[28,81,44,11]])],
  ['rm-edition-digital-business-11', arrange('timeline', 'inset', 'rise', 'report',
    [[6,11,58,51],[6,66,58,26],[69,11,25,81]], [[6,15,88,34],[7,55,52,36],[63,55,31,36]])],
  ['rm-edition-technology-history-18', arrange('timeline', 'film', 'shutter', 'feature',
    [[30,12,64,57],[30,73,64,21],[6,12,19,80]], [[6,33,88,35],[8,72,84,21],[21,10,58,19]])],
  ['rm-edition-technology-history-11', arrange('folio', 'inset', 'lateral', 'feature',
    [[6,11,57,58],[68,14,26,52],[6,73,88,18]], [[6,11,88,35],[35,52,59,39],[6,52,24,39]])],
]);
