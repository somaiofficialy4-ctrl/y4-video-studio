export function validatePublicationHeadline(input: unknown): string | undefined {
  if (input === undefined) return;
  if (typeof input !== 'string') throw new Error('Enter a plain text publication headline.');
  const headline = input.trim();
  if (!headline) return;
  if (headline.length < 4 || headline.length > 100 || /[<>\x00-\x1f]|\bfollow\s+me\b/i.test(headline) || !/\p{L}/u.test(headline)) {
    throw new Error('Enter a publication headline of 4–100 characters, separate from the Follow Me outro.');
  }
  return headline;
}
