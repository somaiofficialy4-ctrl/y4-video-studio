import { topicTerms } from '../../research-relevance.ts';

const concepts: [RegExp, string][] = [
  [/\b(?:caqliga macmalka|garaadka macmalka|sirdoonka macmalka|ai|gemini|chatgpt|copilot|claude|deepseek)\b/i, 'artificial intelligence'],
  [/\b(?:sawir\w*|image generation)\b/i, 'image generation'],
  [/\b(?:codka|codadka|cod|voiceover|narration)\b/i, 'microphone recording'],
  [/\b(?:tafatir\w*|montage|video editing)\b/i, 'video editing'],
  [/\b(?:amni\w*|weerar\w*|jabs\w*|cybersecurity)\b/i, 'cybersecurity'],
  [/\b(?:xogta|xog|database|server)\b/i, 'data center'],
  [/\b(?:ciyaar\w*|gaming|gameplay)\b/i, 'video gaming'],
  [/\b(?:telefoon\w*|moobeel\w*|mobile|smartphone)\b/i, 'smartphone'],
  [/\b(?:barnaamij\w*|app|software|interface)\b/i, 'software interface'],
  [/\b(?:kombiyuutar\w*|kombuyuutar\w*|computer|laptop)\b/i, 'computer'],
  [/\b(?:koodh\w*|scripting|coding|programming)\b/i, 'computer programming'],
  [/\b(?:websay[dht]\w*|mareeg\w*|website|browser)\b/i, 'web browsing'],
  [/\b(?:robot\w*|robotics)\b/i, 'robotics'],
  [/\b(?:shaashad\w*|screen recording)\b/i, 'computer screen'],
  [/\b(?:fariin\w*|farriin\w*|sheeko\w*|chatbot)\b/i, 'chatbot'],
  [/\b(?:lacag\w*|qiimo\w*|ganacsi\w*|business)\b/i, 'business'],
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

export interface FootageQuery { text: string; kind: 'exact' | 'broader' | 'manual'; product?: string }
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

export function searchWords(text: string): string[] {
  return topicTerms(text.replace(/\bai\b/gi, 'artificial intelligence')).map((term) => term.length > 4 && /[a-z]s$/.test(term) && !term.endsWith('ss') ? term.slice(0, -1) : term);
}

export const cleanTitle = (value: string) => clean(value.replace(/[-.]/g, ' ')).toLowerCase();
export function searchRelevance(evidence: string, query: FootageQuery) {
  const terms = new Set(searchWords(evidence));
  const keywords = [...new Set(searchWords(query.text))];
  const matches = keywords.filter((word) => terms.has(word)).length;
  const name = query.product ? cleanTitle(query.product) : '';
  const product = !!name && (/^(?:google )?gemini$/.test(name)
    ? /\bgemini\b/.test(evidence) && /\b(?:google|ai|deepmind|chatbot)\b/.test(evidence)
    : (' ' + evidence + ' ').includes(' ' + name + ' '));
  const supporting = new Set(['video', 'recording', 'interface', 'generation']);
  const distinctive = keywords.filter((word) => !supporting.has(word));
  const visualMatch = matches >= Math.min(keywords.length, 2) && matches > 0 ||
    (query.kind === 'broader' && distinctive.length === 1 && terms.has(distinctive[0]));
  if (query.kind === 'exact' ? !product : !visualMatch) return null;
  const demo = product && /\b(demo\w*|tutorial|walkthrough|gameplay|screen recording|how to|hands on)\b/i.test(evidence);
  return { matches, product, demo };
}
