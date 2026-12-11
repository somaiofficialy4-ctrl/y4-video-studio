import { sections, type ScriptVersion, type ResearchReport } from '../../research-contracts.ts';
import { productIntents } from '../../product-intents.ts';
import { topicTerms } from '../../research-relevance.ts';

const concepts: [RegExp, string][] = [
  [/\b(?:caqliga macmalka|garaadka macmalka|sirdoonka macmalka|ai|gemini|chatgpt|copilot|claude|deepseek)\b/i, 'artificial intelligence'],
  [/\b(?:sawir\w*|image generat(?:ion|or))\b/i, 'image generation'],
  [/\b(?:codka|codadka|cod|voiceover|narration|microphone)\b/i, 'microphone recording'],
  [/\b(?:tafatir\w*|montage|video editing)\b/i, 'video editing'],
  [/\b(?:amni\w*|weerar\w*|jabs\w*|cybersecurity)\b/i, 'cybersecurity'],
  [/\b(?:xogta|xog|database|server)\b/i, 'data center'],
  [/\b(?:ciyaar\w*|gaming|gameplay)\b/i, 'video gaming'],
  [/\b(?:telefoon\w*|moobeel\w*|mobile|smartphone|cell phone|mobile phone|handset)\b/i, 'smartphone'],
  [/\b(?:barnaamij\w*|app|software|interface)\b/i, 'software interface'],
  [/\b(?:kombiyuutar\w*|kombuyuutar\w*|computer|laptop)\b/i, 'computer'],
  [/\b(?:koodh\w*|scripting|coding|programming)\b/i, 'computer programming'],
  [/\b(?:websay[dht]\w*|mareeg\w*|website|browser)\b/i, 'web browsing'],
  [/\b(?:robot\w*|robotics)\b/i, 'robotics'],
  [/\b(?:shaashad\w*|screen recording)\b/i, 'computer screen'],
  [/\b(?:fariin\w*|farriin\w*|sheeko\w*|kaaliye\w*|chatbot|chat bot|virtual assistant|ai assistant)\b/i, 'chatbot'],
  [/\b(?:lacag\w*|qiimo\w*|ganacsi\w*|business)\b/i, 'business'],
  [/\b(?:daruur\w*|cloud computing)\b/i, 'cloud computing'],
  [/\b(?:shabakad\w*|network infrastructure)\b/i, 'network infrastructure'],
  [/\b(?:furaha sirta|password)\b/i, 'password entry'],
  [/\b(?:khariidad\w*|navigation map|gps)\b/i, 'digital map'],
  [/\b(?:baytari\w*|battery charging)\b/i, 'battery charging'],
  [/\b(?:sameecad\w*|headphones)\b/i, 'headphones'],
  [/\b(?:luuqad\w*|turjumaad\w*|translation app)\b/i, 'language translation'],
  [/\b(?:ubax\w*|flowers?)\b/i, 'flowers'],
];
const productNames = /\b(?:(?:Google )?Gemini(?: [23](?:\.\d)?)?|ChatGPT|Adobe Firefly|Firefly|Midjourney|Microsoft Copilot|Copilot|Claude|GTA (?:VI|6|V)|CapCut|DaVinci Resolve|Windows(?: 11| 10)?|Android|iPhone|Photoshop|Stable Diffusion|DeepSeek|ArtCraft|Notion|Canva|Perplexity|Blender|OBS Studio|Visual Studio Code|Linux)\b/gi;
export const namedProducts = (text: string) => text.match(productNames) ?? [];
const nonNames = new Set(['ma', 'la', 'ee', 'si', 'waa', 'waxaan', 'waxay', 'waxaa', 'waxa', 'haddii', 'marka', 'ugu',
  'sida', 'tani', 'adiga', 'adeegsiga', 'isticmaalka', 'barnaamijka', 'sawirka', 'samee', 'y4',
  'the', 'what', 'how', 'new', 'review', 'guide', 'demo', 'tutorial', 'technology', 'software', 'video', 'ai']);
const clean = (value: string) => value.normalize('NFKC').replace(/[^\p{L}\p{N}. +#-]/gu, ' ').replace(/\s+/g, ' ').trim();
const uniq = (values: string[]) => [...new Map(values.filter(Boolean).map((value) => [value.toLowerCase(), value])).values()];
export const englishVisuals = (text: string) => concepts.flatMap(([pattern, phrase]) => pattern.test(text) ? [phrase] : []);

export interface FootageQuery { text: string; feature?: string; kind: 'exact' | 'broader' | 'manual'; product?: string }
export function footageQueries(topic: string, narration = '', manual = '', category = ''): FootageQuery[] {
  const explicit = clean(manual).slice(0, 100).trim();
  if (explicit) return [{ text: explicit, kind: 'manual', product: explicit.match(productNames)?.[0] }];

  const mixedCase = (value: string) => (value.match(/\b(?:[A-Z]{2,}[\w-]*|[A-Z][a-z]+[A-Z][\w-]*)\b/g) ?? [])
    .filter((word) => !nonNames.has(word.toLowerCase()));
  const quoted = ((topic + ' ' + narration).match(/[“"][^“”"]{2,50}[”"]/g) ?? []).map(clean);
  const titleBrand = topic.match(/^([A-Z][a-z][\w-]+)\s+(?:AI|tutorial|review|demo)\b/)?.[1];
  const names = uniq([...(narration.match(productNames) ?? []), ...(topic.match(productNames) ?? []),
    ...quoted, ...mixedCase(narration), ...mixedCase(topic), ...(titleBrand ? [titleBrand] : [])]);
  const products = names.filter((name) => !names.some((other) =>
    other !== name && other.toLowerCase().endsWith(' ' + name.toLowerCase()))).slice(0, 2);
  const sceneVisuals = englishVisuals(narration);
  const focusedScene = sceneVisuals.filter((phrase) => phrase !== 'artificial intelligence');
  const topicVisuals = englishVisuals(topic);
  const topicPhrase = clean(topic).split(' ').filter((word) => !nonNames.has(word.toLowerCase())).slice(0, 4).join(' ').toLowerCase();
  const visual = uniq([...focusedScene, ...sceneVisuals, ...topicVisuals]);
  const support = visual.includes('artificial intelligence') ? 'chatbot' :
    visual.includes('image generation') ? 'digital art' : visual.length ? 'computer' : '';
  const somaliTopic = /\b(?:sida|waxaa|waxay|waxaan|cusub|ogtahay|adeegsiga|isticmaalka|iyo|loogu|kaaga)\b/i.test(topic);
  const categoryVisuals: Record<string, string[]> = {
    AI: ['artificial intelligence', 'chatbot'], Cybersecurity: ['cybersecurity', 'data center'],
    Gaming: ['video gaming', 'game controller'], Software: ['software interface', 'computer'],
    Technology: ['computer', 'technology'],
  };
  const original = !products.length && !somaliTopic ? topicPhrase : '';
  const broader = uniq([
    ...(!sceneVisuals.length ? [original] : []),
    ...visual, support, original,
    ...(somaliTopic || (products.length && !visual.length) ? categoryVisuals[category] ?? [] : []),
  ]).slice(0, 2);
  const exact: FootageQuery[] = products.map((product) => ({ text: product, kind: 'exact', product }));
  return [...exact, ...broader.map((text): FootageQuery => ({ text: text.slice(0, 100), kind: 'broader', product: products[0] }))]
    .filter((query) => Boolean(query.text)).slice(0, 3);
}

export function sceneProducts(narration: string, topic = ''): string[] {
  const sceneTerms = new Set(searchWords(narration));
  return uniq([...namedProducts(narration), ...footageQueries(topic, narration)
    .flatMap(({ product }) => product && searchWords(product).every((word) => sceneTerms.has(word)) ? [product] : [])]).slice(0, 2);
}

// Project context can identify a product named in the scene. Search subjects still come from its narration.
export function sceneFootageQueries(narration: string, topic: string): FootageQuery[] {
  const products = sceneProducts(narration, topic);
  const visuals = englishVisuals(narration).sort((a, b) => Number(a === 'artificial intelligence') - Number(b === 'artificial intelligence'));
  const simpler: Record<string, string> = {
    'video gaming': 'gaming', 'computer programming': 'coding', 'software interface': 'app interface',
    'microphone recording': 'microphone', 'image generation': 'image generator', 'web browsing': 'browser',
    'artificial intelligence': 'AI',
  };
  const interfaceProduct = interfaceSubject('', narration) ??
    (footageFeatures(narration).length || visuals.some((visual) => visual !== 'microphone recording') || /\b(?:gemini|su'aal|jawaab|qorista|falanqayn|barnaamijka)\b/i.test(narration)
      ? interfaceSubject(topic) : undefined);
  const product = interfaceProduct ?? products[0];
  const focused = visuals[0];
  if (interfaceProduct) return [
    ...footageFeatures(narration).slice(0, 4).map((feature): FootageQuery =>
      ({ text: interfaceProduct + ' ' + feature + ' demo', feature, kind: 'exact', product })),
    { text: interfaceProduct + ' demo', kind: 'exact', product },
    { text: interfaceProduct, kind: 'exact', product },
  ];
  return [
    ...products.flatMap((name): FootageQuery[] => [
      { text: [name, focused && focused !== 'artificial intelligence' ? focused : '', 'demo'].filter(Boolean).join(' '), kind: 'exact', product: name },
      { text: name, kind: 'exact', product: name },
    ]),
    ...uniq([...visuals.slice(0, 3), ...visuals.slice(0, 2).map((visual) => simpler[visual] ?? '')])
      .map((text): FootageQuery => ({ text, kind: 'broader', product })),
  ];
}

export function searchWords(text: string): string[] {
  return topicTerms(text.replace(/\bai\b/gi, 'artificial intelligence')).map((term) => term.length > 4 && /[a-z]s$/.test(term) && !term.endsWith('ss') ? term.slice(0, -1) : term);
}

export const cleanTitle = (value: string) => clean(value.replace(/[-.]/g, ' ')).toLowerCase();
const visualAliases = [
  ['smartphone', /\b(?:smartphones?|smart phones?|phones?|handsets?|mobile phones?|cellphones?|cell phones?|iphone)\b/i],
  ['chatbot', /\b(?:chatbots?|chat bots?|ai assistants?|virtual assistants?|conversational ai|chat interfaces?|voice assistants?|llm chats?)\b/i],
  ['artificial intelligence', /\b(?:artificial intelligence|ai|machine learning|neural networks?|chatbots?|chat bots?|llms?)\b/i],
  ['computer', /\b(?:computers?|laptops?|desktops?|workstations?)\b/i],
] as const;
const conflictingContext = [
  /\b(?:underwater|fish|fishes|aquarium|ocean|marine wildlife|reef|sharks?|scuba)\b/i,
  /\b(?:military|army|soldiers?|navy|armed forces|classroom|cadets?)\b/i,
  /\b(?:manufactur\w*|factory|assembly line|industrial production|circuit board assembly)\b/i,
  /\b(?:zodiac|astrology|constellations?|horoscopes?|astronauts?|nasa)\b/i,
];

const supportTerms = new Set(['video', 'recording', 'interface', 'generation', 'screen', 'demo', 'footage', 'background',
  'assistant', 'intelligence', 'artificial', 'business', 'technology']);
export const conflictingFootage = (expected: string, evidence: string) =>
  conflictingContext.some((pattern) => pattern.test(evidence) && !pattern.test(expected));

const prohibitedVisual = /\b(?:keynote|conference|panel discussion|interview|presenter|people|person|woman|women|man|men|portrait|avatar|human character|server room|server warehouse|server racks?|data cent(?:er|re))\b/i;
const productInterface = /\b(?:screen recording|screen capture|interface|walkthrough|demo|app demo|website demo|product demo|tutorial|gameplay)\b/i;
const softwareSubject = /\b(?:gemini|chatgpt|claude|copilot|firefly|midjourney|notion|canva|photoshop|capcut|deepseek|perplexity)\b/i;

export function interfaceSubject(topic: string, scene = ''): string | undefined {
  return namedProducts(scene + ' ' + topic).filter((name) => softwareSubject.test(name))
    .sort((a, b) => b.length - a.length)[0];
}

export function footageExclusion(evidence: string, product?: string, expected = ''): string | null {
  const nature = /\b(?:forest|rainforest|river|waterfall|nature landscape)\b/i;
  const context = cleanTitle(evidence);
  if (prohibitedVisual.test(context) || (nature.test(context) && !nature.test(expected))) return 'Metadata describes people, unrelated scenery, or generic infrastructure.';
  if (product && interfaceSubject(product) && (!productInterface.test(context) ||
      !searchRelevance(context, { text: product, kind: 'exact', product })?.product)) {
    return 'No matching product interface demonstration in the available metadata.';
  }
  return null;
}

export function searchRelevance(evidence: string, query: FootageQuery, scene = '') {
  const expected = query.text + ' ' + scene;
  const digital = visualAliases.some(([, pattern]) => pattern.test(expected)) || !!query.product ||
    englishVisuals(expected).some((visual) => visual !== 'flowers');
  if (digital && conflictingFootage(expected, evidence)) return null;
  if (query.feature && !footageFeatures(evidence).includes(query.feature)) return null;

  const terms = new Set(searchWords(evidence));
  const keywords = searchWords(query.text);
  const matching = keywords.filter((word) => terms.has(word));
  const name = query.product ? cleanTitle(query.product) : '';
  const product = !!name && (/^(?:google )?gemini(?: \d.*)?$/.test(name)
    ? /\bgemini\b/.test(evidence) && /\b(?:google|ai|artificial intelligence|deepmind|chatbot|chat bot|demo|tutorial|walkthrough|screen recording)\b/.test(evidence) &&
      searchWords(name).filter((word) => /^\d/.test(word)).every((word) => terms.has(word))
    : searchWords(name).length > 0 && searchWords(name).every((word) => terms.has(word)));
  const groups = visualAliases.filter(([, pattern]) => pattern.test(query.text));
  const visualGroups = groups.filter(([, pattern]) => pattern.test(evidence));
  const informative = keywords.filter((word) => !supportTerms.has(word));
  const partial = informative.length === 1 && terms.has(informative[0]);
  const visualMatch = groups.length ? visualGroups.length > 0 : partial || matching.length >= 2 ||
    (keywords.length === 1 && matching.length === 1 && query.kind === 'manual');
  if (query.kind === 'exact' ? !product : !product && !visualMatch) return null;
  const demo = product && /\b(demo\w*|tutorial|walkthrough|gameplay|screen recording|how to|hands on)\b/i.test(evidence);
  return { matches: matching.length + visualGroups.length * 3 + (product ? 8 : 0), product, demo };
}

export function searchAlternatives(query: string): string[] {
  const alternatives: string[] = [];
  if (visualAliases[0][1].test(query)) alternatives.push('mobile phone screen', 'smartphone app tutorial');
  if (visualAliases[1][1].test(query)) alternatives.push('chat interface screen recording', 'virtual assistant demo');
  if (!alternatives.length && visualAliases[2][1].test(query)) alternatives.push('AI chat interface', 'AI software screen recording');
  if (!alternatives.length && query.trim()) {
    const subject = query.replace(/\b(?:demo|tutorial|footage|screen recording)\b/gi, '').trim();
    if (subject) alternatives.push((subject + ' screen recording').slice(0, 100), (subject + ' walkthrough').slice(0, 100));
  }
  return alternatives.filter((value) => cleanTitle(value) !== cleanTitle(query));
}

export function verifiedFeatureClaims(narration: string, script: ScriptVersion | undefined, reports: ResearchReport[]) {
  const features = footageFeatures(narration);
  if (!features.length || script?.state !== 'approved') return [];
  const matching = sections.filter((section) => script.narration[section].includes(narration));
  if (matching.length !== 1) return [];
  const cited = new Set(script.citations[matching[0]]);
  return reports.flatMap(({ sources, claims }) => claims.filter((claim) =>
    claim.status === 'user-verified' && cited.has(claim.sourceUrl) &&
    sources.some(({ url }) => url === claim.sourceUrl) &&
    footageFeatures(claim.text).some((feature) => features.includes(feature))));
}

// Only use a product name from a cited, reviewed claim about the narrated feature.
// Never send claim text or source URLs as provider keywords.
export function footageTopic(narration: string, title: string, script: ScriptVersion | undefined, reports: ResearchReport[]) {
  if (interfaceSubject(title, narration)) return title;
  const products = new Set<string>();
  for (const claim of verifiedFeatureClaims(narration, script, reports)) {
    for (const name of namedProducts(claim.text)) {
      if (interfaceSubject(name)) products.add(name.toLowerCase());
    }
  }
  return products.size === 1 ? [...products][0] : title;
}

export function footageFeatures(text: string) {
  const intents = productIntents(text
    .replace(/\bupload\w*\s+(?:an?\s+)?(?:images?|photos?)\b/gi, 'images')
    .replace(/\b(?:pdfs?|files?)\b/gi, 'documents')
    .replace(/\bfix(?:ing)? (?:code |programming )?(?:bugs?|errors?)\b/gi, 'debug'));
  // A programming tutorial alone does not demonstrate debugging.
  return intents.filter((intent) => !(intent === 'explain programming code' && intents.includes('debug code errors')));
}
