import { hyperframesEditions, remotionEditions, type HyperFramesEditionId, type RemotionEditionId } from './catalog-editions.ts';

type Rect = readonly [x: number, y: number, width: number, height: number];

type Layout = readonly [footage: Rect, headline: Rect, graphic: Rect];

type Motif = 'index' | 'compare' | 'route' | 'focus' | 'folio' | 'signal' | 'sequence' | 'stack' | 'aperture' | 'timeline' | 'brackets';
type Frame = 'flat' | 'browser' | 'device' | 'film' | 'glass' | 'inset';
type Reveal = 'rise' | 'sweep' | 'depth' | 'still' | 'lateral' | 'shutter';

function recipe<C extends string>(name: string, category: C, label: string, motif: Motif, frame: Frame, reveal: Reveal,
  landscape: Layout, portrait: Layout) {
  return { name, category, label, motif, frame, reveal, landscape, portrait };
}

// Each line authors a complete layout. Geometry is separate for each orientation.
// Graphics use scene and clip position from the timeline, never fabricated statistics.
export const remotionEditorial = {
  'release-desk': recipe('Release Desk', 'AI News and Updates', 'War cusub', 'signal', 'flat', 'sweep',
    [[30,19,65,65],[5,23,22,49],[5,86,90,6]], [[5,36,90,45],[8,14,88,17],[8,84,84,7]]),
  'implication-fold': recipe('Implications Fold', 'AI News and Updates', 'Maxay ka dhigan tahay?', 'compare', 'inset', 'rise',
    [[5,16,54,61],[63,24,33,32],[63,62,33,22]], [[8,13,84,38],[8,55,84,16],[8,74,84,17]]),
  'evidence-index': recipe('Evidence Index', 'Animated Infographics', 'Qodobbada muhiimka ah', 'index', 'flat', 'rise',
    [[8,29,59,60],[8,11,87,14],[71,31,25,54]], [[9,30,82,33],[10,12,82,13],[9,67,82,23]]),
  'process-ribbon': recipe('Process Ribbon', 'Animated Infographics', 'Habka', 'route', 'inset', 'sweep',
    [[18,25,64,52],[11,11,82,12],[11,79,82,10]], [[9,41,82,35],[9,12,82,15],[11,80,78,13]]),
  'product-isolation': recipe('Product Isolation', 'AI Product Showcase', 'Aaladda', 'focus', 'glass', 'depth',
    [[42,11,48,78],[8,37,28,38],[8,14,25,16]], [[15,29,70,50],[10,13,80,13],[18,82,64,10]]),
  'browser-dossier': recipe('Browser Dossier', 'Website Demonstration', 'Bogga iyo shaqadiisa', 'folio', 'browser', 'sweep',
    [[9,15,72,64],[11,81,69,13],[83,19,13,56]], [[5,19,90,43],[8,67,84,15],[10,84,80,8]]),
  'phone-vertical': recipe('Vertical App Brief', 'Mobile App Showcase', 'Barnaamijka mobilka', 'stack', 'device', 'rise',
    [[12,10,28,82],[49,22,45,32],[49,61,35,25]], [[29,18,42,58],[8,77,84,12],[8,12,84,5]]),
  'alternatives-bench': recipe('Alternatives Bench', 'Software Comparison', 'Kala doorasho', 'compare', 'flat', 'sweep',
    [[19,25,65,52],[19,10,72,12],[5,33,11,39]], [[13,28,74,38],[8,13,87,13],[13,70,74,19]]),
  'incident-strip': recipe('Incident Strip', 'Cybersecurity Alerts', 'Digniin amni', 'signal', 'inset', 'sweep',
    [[32,27,63,59],[6,38,23,41],[6,11,89,11]], [[7,43,86,42],[8,21,84,18],[8,11,84,7]]),
  'principle-diagram': recipe('Principle Diagram', 'Technology Explainers', 'Sida ay u shaqayso', 'route', 'glass', 'depth',
    [[50,18,44,62],[6,19,37,27],[6,51,39,27]], [[10,30,80,47],[10,13,80,15],[10,81,80,13]]),
  'wide-reveal': recipe('Wide Reveal', 'Cinematic Technology', 'Muuqaalka', 'folio', 'film', 'depth',
    [[4,29,92,47],[22,10,60,17],[24,80,52,9]], [[4,31,92,35],[13,15,74,14],[13,71,74,12]]),
  'quiet-focus': recipe('Quiet Focus', 'Minimalist Professional', 'Aragti', 'focus', 'flat', 'still',
    [[23,14,54,53],[23,70,54,16],[81,24,10,30]], [[14,17,72,41],[14,64,72,18],[14,85,72,6]]),
  'orbit-deck': recipe('Orbit Deck', 'Futuristic Technology', 'Jiilka cusub', 'route', 'glass', 'depth',
    [[10,21,55,57],[70,27,25,25],[70,58,25,28]], [[12,35,76,35],[12,15,76,16],[12,74,76,15]]),
  'depth-library': recipe('Depth Library', '3D Motion Graphics', 'Lakabyada', 'stack', 'glass', 'depth',
    [[23,17,59,61],[25,82,62,12],[6,19,13,48]], [[13,23,74,47],[13,74,74,14],[14,12,72,8]]),
  'match-report': recipe('Match Report', 'Gaming News', 'Ciyaaraha', 'signal', 'film', 'rise',
    [[7,24,76,62],[8,11,81,10],[86,31,10,52]], [[6,38,88,40],[8,11,82,15],[8,28,82,8]]),
  'archive-ledger': recipe('Archive Ledger', 'Technology History', 'Raadka taariikhda', 'sequence', 'film', 'rise',
    [[34,27,61,62],[5,11,89,13],[7,27,23,62]], [[7,34,86,38],[7,12,86,17],[7,76,86,16]]),
  'live-dispatch': recipe('Live Dispatch', 'Breaking News', 'War degdeg ah', 'signal', 'flat', 'sweep',
    [[6,12,67,71],[78,29,18,42],[6,86,90,7]], [[6,18,88,47],[8,70,84,16],[8,89,84,7]]),
  'review-card': recipe('Review Card', 'Product Reviews', 'Dib u eegis', 'compare', 'glass', 'rise',
    [[8,17,55,69],[67,19,28,31],[67,54,28,33]], [[10,25,80,43],[10,11,80,12],[10,72,80,19]]),
  'guided-columns': recipe('Guided Columns', 'Step-by-Step Tutorials', 'Tallaabo tallaabo', 'sequence', 'browser', 'rise',
    [[33,25,62,59],[5,17,25,24],[5,45,25,40]], [[10,22,80,36],[10,11,80,9],[10,61,80,29]]),
  'open-changelog': recipe('Open Changelog', 'Open Source Software', 'Koodh furan', 'index', 'browser', 'sweep',
    [[6,33,71,56],[6,13,73,16],[80,30,16,59]], [[9,29,82,39],[8,11,84,14],[10,73,80,18]]),
  'morning-brief': recipe('Morning Brief', 'Technology News', 'Warbixinta maanta', 'index', 'browser', 'rise',
    [[9,26,60,49],[10,11,79,11],[10,79,61,13]], [[7,26,86,48],[8,12,84,10],[10,79,79,14]]),
  'signal-for-social': recipe('Social Signal', 'Social Media Technology', 'Baraha bulshada', 'signal', 'device', 'sweep',
    [[62,15,26,71],[8,21,44,33],[8,62,46,21]], [[31,20,38,56],[11,78,78,13],[12,11,76,7]]),
  'comparison-matrix': recipe('Comparison Matrix', 'Data Visualization', 'Xogta la barbar dhigay', 'compare', 'inset', 'rise',
    [[7,21,45,65],[56,11,39,24],[56,39,39,47]], [[10,37,80,35],[8,11,84,15],[8,75,84,16]]),
  'business-workflow': recipe('Business Workflow', 'Digital Business', 'Habka shaqada', 'route', 'flat', 'sweep',
    [[45,27,50,60],[8,13,83,10],[8,31,33,51]], [[10,39,80,35],[9,14,82,17],[13,77,74,13]]),
  'experimental-mask': recipe('Mask Workshop', 'Experimental Motion Design', 'Qaabka muuqaalka', 'stack', 'inset', 'depth',
    [[5,13,63,57],[7,75,87,14],[74,14,19,57]], [[5,29,90,33],[10,68,80,20],[12,13,76,12]]),
  'engineering-board': recipe('Engineering Board', 'Programming and Development', 'Sida koodhku u dhisan yahay', 'sequence', 'browser', 'sweep',
    [[15,33,78,57],[8,12,63,17],[77,13,16,16]], [[9,35,82,54],[9,12,77,16],[8,91,84,6]]),
  'field-notebook': recipe('Field Notebook', 'Documentary Technology', 'Qoraalka goobta', 'folio', 'flat', 'still',
    [[8,15,51,70],[64,39,31,47],[64,15,31,19]], [[8,17,84,40],[10,62,80,19],[10,85,80,10]]),
  'artifact-shelf': recipe('Artifact Shelf', 'Technology History', 'Qalabkii hore', 'index', 'glass', 'depth',
    [[27,31,64,49],[12,12,80,17],[9,34,14,45]], [[12,40,76,42],[8,15,84,21],[11,85,78,9]]),
  'data-storyboard': recipe('Data Storyboard', 'Animated Infographics', 'Qaybaha xogta', 'sequence', 'flat', 'sweep',
    [[34,16,61,67],[7,45,23,37],[7,14,21,23]], [[9,50,82,38],[8,16,84,20],[9,39,82,8]]),
  'progressive-inspection': recipe('Progressive Inspection', 'Product Reviews', 'Tijaabo iyo natiijo', 'focus', 'browser', 'rise',
    [[11,16,66,63],[11,82,74,12],[81,18,13,58]], [[8,21,84,48],[8,73,84,17],[11,11,78,8]]),
} as const;

export const hyperframesEditorial = {
  'hf-update-wire': recipe('Update Wire', 'AI News and Updates', 'Wargelinta AI', 'signal', 'browser', 'sweep',
    [[7,24,57,63],[68,24,27,43],[68,72,25,11]], [[8,18,84,42],[8,64,84,17],[8,84,84,8]]),
  'hf-context-sheet': recipe('Context Sheet', 'AI News and Updates', 'Macnaha warka', 'folio', 'flat', 'still',
    [[36,32,59,52],[9,13,79,14],[8,34,24,48]], [[12,34,76,39],[12,16,76,14],[12,78,76,12]]),
  'hf-linked-stages': recipe('Linked Stages', 'Animated Infographics', 'Hab-socodka', 'route', 'inset', 'sweep',
    [[5,35,60,53],[5,12,54,18],[69,20,26,64]], [[8,50,84,37],[8,11,84,13],[8,28,84,18]]),
  'hf-compare-sheet': recipe('Compare Sheet', 'Animated Infographics', 'Isbarbardhig', 'compare', 'glass', 'rise',
    [[45,14,49,68],[7,23,34,27],[7,53,34,26]], [[9,20,82,36],[9,59,82,14],[9,76,82,14]]),
  'hf-tech-dispatch': recipe('Tech Dispatch', 'Technology News', 'Wararka teknoolojiyada', 'signal', 'film', 'rise',
    [[16,17,76,55],[16,75,70,16],[5,24,8,44]], [[6,27,88,40],[7,71,86,15],[8,14,84,9]]),
  'hf-product-gallery': recipe('Product Gallery', 'AI Product Showcase', 'Aaladda AI', 'stack', 'glass', 'depth',
    [[43,18,45,70],[6,17,26,27],[6,48,29,38]], [[19,31,62,48],[10,13,80,12],[19,82,62,11]]),
  'hf-mobile-notebook': recipe('Mobile Notebook', 'Mobile App Showcase', 'Tijaabada app-ka', 'folio', 'device', 'rise',
    [[44,10,25,78],[7,28,31,33],[73,22,22,61]], [[27,29,46,47],[10,12,80,14],[11,80,78,13]]),
  'hf-counterpoint': recipe('Counterpoint Stage', 'Software Comparison', 'Labada doorasho', 'compare', 'inset', 'sweep',
    [[24,12,70,56],[22,72,72,18],[5,18,16,50]], [[8,34,84,41],[8,17,84,14],[8,78,84,13]]),
  'hf-advisory': recipe('Advisory Desk', 'Cybersecurity Alerts', 'Ogeysiiska amniga', 'index', 'browser', 'rise',
    [[9,30,54,56],[9,12,54,14],[67,19,27,67]], [[9,41,82,43],[9,12,82,14],[9,29,82,9]]),
  'hf-inner-workings': recipe('Inner Workings', 'Technology Explainers', 'Gudaha aaladda', 'focus', 'inset', 'depth',
    [[22,27,53,63],[23,10,58,14],[78,28,16,55]], [[12,35,76,42],[13,16,74,15],[12,81,76,10]]),
  'hf-film-matinee': recipe('Film Matinee', 'Cinematic Technology', 'Daah-furka', 'folio', 'film', 'depth',
    [[6,35,88,49],[8,12,58,19],[69,14,24,14]], [[5,29,90,42],[7,12,86,13],[18,75,64,12]]),
  'hf-paper-cut': recipe('Paper Cut', 'Minimalist Professional', 'Qodobka', 'folio', 'flat', 'still',
    [[35,14,49,60],[9,76,75,16],[7,25,23,30]], [[19,26,62,35],[11,65,78,18],[12,17,76,7]]),
  'hf-signal-grid': recipe('Signal Grid', 'Futuristic Technology', 'Hirarka cusub', 'route', 'glass', 'sweep',
    [[7,19,78,57],[8,79,83,13],[87,19,9,57]], [[6,31,88,45],[8,79,84,14],[9,15,82,12]]),
  'hf-parallax-matte': recipe('Parallax Matte', '3D Motion Graphics', 'Qoto-dheeraanta', 'stack', 'film', 'depth',
    [[17,17,68,68],[6,10,89,7],[87,26,9,53]], [[13,28,75,39],[11,71,78,21],[15,12,70,12]]),
  'hf-game-scan': recipe('Game Scan', 'Gaming News', 'Wararka ciyaaraha', 'focus', 'glass', 'sweep',
    [[14,13,56,77],[74,32,22,40],[74,77,22,12]], [[7,30,86,46],[10,12,80,15],[13,80,74,10]]),
  'hf-documentary-margin': recipe('Documentary Margin', 'Documentary Technology', 'Cutubka', 'sequence', 'film', 'rise',
    [[31,10,63,65],[33,78,59,15],[6,17,21,59]], [[7,20,86,46],[8,70,84,14],[8,87,84,8]]),
  'hf-breaking-board': recipe('Breaking Board', 'Breaking News', 'War hadda soo baxay', 'signal', 'inset', 'sweep',
    [[31,22,64,67],[5,18,23,35],[5,58,23,31]], [[5,37,90,48],[7,13,86,15],[7,29,86,6]]),
  'hf-review-folio': recipe('Review Folio', 'Product Reviews', 'Faallo farsamo', 'index', 'flat', 'still',
    [[21,15,72,51],[19,71,74,20],[6,20,11,43]], [[9,40,82,36],[9,13,82,23],[9,80,82,12]]),
  'hf-tutorial-rail': recipe('Tutorial Rail', 'Step-by-Step Tutorials', 'Baro tallaabada', 'sequence', 'browser', 'rise',
    [[38,20,56,65],[6,25,28,24],[6,53,28,29]], [[11,30,78,41],[11,15,78,12],[11,74,78,15]]),
  'hf-dev-inspector': recipe('Developer Inspector', 'Programming and Development', 'Deegaanka horumarinta', 'stack', 'browser', 'sweep',
    [[7,19,68,66],[77,18,19,42],[77,63,19,22]], [[8,21,84,55],[8,80,84,14],[8,12,84,6]]),
  'hf-browser-story': recipe('Browser Story', 'Website Demonstration', 'Bogga shaqaynaya', 'route', 'browser', 'rise',
    [[40,16,54,66],[7,13,29,35],[7,51,29,31]], [[7,39,86,40],[9,12,82,16],[9,31,82,6]]),
  'hf-open-log': recipe('Open Log', 'Open Source Software', 'Isbeddelka mashruuca', 'sequence', 'inset', 'sweep',
    [[9,23,55,65],[68,14,27,29],[68,48,27,39]], [[8,31,84,43],[8,13,84,15],[8,78,84,14]]),
  'hf-metrics-pane': recipe('Metrics Pane', 'Data Visualization', 'Akhrinta xogta', 'index', 'glass', 'still',
    [[9,33,73,47],[8,11,87,16],[85,34,11,46]], [[11,49,78,38],[10,10,80,20],[11,33,78,13]]),
  'hf-commerce-rail': recipe('Commerce Rail', 'Digital Business', 'Ganacsiga dijitaalka', 'sequence', 'flat', 'rise',
    [[6,18,63,59],[9,80,78,13],[74,25,21,47]], [[10,25,80,43],[11,72,78,18],[9,12,82,10]]),
  'hf-post-study': recipe('Post Study', 'Social Media Technology', 'Falanqaynta qoraalka', 'focus', 'device', 'sweep',
    [[19,11,29,78],[53,45,42,43],[55,13,38,25]], [[25,32,50,55],[9,16,82,14],[19,89,62,7]]),
  'hf-motion-cutaway': recipe('Motion Cutaway', 'Experimental Motion Design', 'Isbeddelka muuqaalka', 'stack', 'inset', 'depth',
    [[29,18,58,72],[5,12,20,47],[5,64,20,24]], [[7,29,86,45],[10,79,80,14],[16,13,68,12]]),
  'hf-research-update': recipe('Research Update', 'AI News and Updates', 'Cusboonaysiinta cilmi-baarista', 'index', 'glass', 'depth',
    [[44,23,51,64],[7,42,32,39],[7,13,32,22]], [[11,36,78,49],[8,12,84,13],[11,27,78,7]]),
  'hf-depth-explainer': recipe('Depth Explainer', 'Technology Explainers', 'Sharaxaadda farsamada', 'route', 'film', 'depth',
    [[28,11,62,64],[15,79,75,14],[5,17,19,56]], [[10,27,80,38],[9,68,82,17],[10,13,80,11]]),
  'hf-archival-fold': recipe('Archival Fold', 'Technology History', 'Kayd iyo taariikh', 'folio', 'flat', 'rise',
    [[6,28,62,60],[72,32,23,49],[6,11,64,14]], [[10,23,80,44],[10,72,80,21],[12,12,76,8]]),
  'hf-rapid-corrections': recipe('Rapid Corrections', 'Breaking News', 'Waxa la saxay', 'compare', 'browser', 'sweep',
    [[37,13,57,68],[6,28,27,47],[37,85,57,9]], [[8,42,84,41],[8,11,84,16],[8,30,84,8]]),
} as const;

export type RemotionEditorialId = keyof typeof remotionEditorial | RemotionEditionId;
export type HyperFramesEditorialId = keyof typeof hyperframesEditorial | HyperFramesEditionId;
export type EditorialRecipe = ReturnType<typeof recipe> & { treatment?: 'report' | 'technical' | 'feature' | 'quiet'; chapterMotif?: Motif };

const remotionEditionRecipes = new Map<string, EditorialRecipe>(remotionEditions.map(({ id, recipe }) => [id, recipe]));
const hyperframesEditionRecipes = new Map<string, EditorialRecipe>(hyperframesEditions.map(({ id, recipe }) => [id, recipe]));

export function remotionRecipe(id: string): EditorialRecipe | undefined {
  return Object.hasOwn(remotionEditorial, id) ? remotionEditorial[id as keyof typeof remotionEditorial] : remotionEditionRecipes.get(id);
}

export function hyperframesRecipe(id: string): EditorialRecipe | undefined {
  return Object.hasOwn(hyperframesEditorial, id) ? hyperframesEditorial[id as keyof typeof hyperframesEditorial] : hyperframesEditionRecipes.get(id);
}
