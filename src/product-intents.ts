const features = [
  ['upload files documents', /\b(?:dukument\w*|fayl\w*|documents?|upload\w*)\b/i],
  ['understand uploaded images', /\b(?:sawirr?\w*|images?|photos?)\b/i],
  ['debug code errors', /\b(?:khaladaad\w*|debug\w*)\b/i],
  ['verify inaccurate responses', /\b(?:hubi\w*|khalad\s+noqon|inaccurate|verify|double.check|mistakes?)\b/i],
  ['learn languages practice', /\b(?:luuqad\w*|learn languages?|language practice)\b/i],
  ['learning explanations', /\b(?:cashar\w*|arday\w*|guided learning|explain\w*)\b/i],
  ['write draft text', /\b(?:qoraal\w*|qorista|writ\w*|draft\w*)\b/i],
  ['explain programming code', /\b(?:code\w*|kood\w*|programming|coding)\b/i],
  ['brainstorm ideas planning', /\b(?:fikrad\w*|qorshe\w*|brainstorm\w*|planning)\b/i],
  ['web mobile app availability', /\b(?:gemini\.google\.com|soo dejiso|app-ka|mobile app|web app)\b/i],
  ['ask questions answers', /\b(?:weydiin\w*|su['’]?aal\w*|ask questions?|answer questions?)\b/i],
  ['AI assistant tasks', /\b(?:kaaliye\w*|AI assistant|virtual assistant)\b/i],
] as const;

export function productIntents(text: string): string[] {
  return features.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}
