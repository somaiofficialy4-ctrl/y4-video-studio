export class AnalyticsThumbnails {
  private readonly cache = new Map<string, { expires: number; image: Promise<Uint8Array | undefined> }>();
  constructor(private readonly allowed: (id: string) => boolean, private readonly fetcher: typeof fetch = fetch) {}

  async response(id: string) {
    const absent = () => new Response(null, { status: 404 });
    if (!/^[\w-]{11}$/.test(id) || !this.allowed(id)) return absent();
    try {
      let result = this.cache.get(id);
      if (!result || result.expires <= Date.now()) {
        if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value!);
        result = { expires: Date.now() + 300_000, image: this.load(id) };
        this.cache.set(id, result);
      }
      const bytes = await result.image;
      return bytes && this.allowed(id) ? new Response(Uint8Array.from(bytes), { headers: {
        'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      } }) : absent();
    } catch { this.cache.delete(id); return absent(); }
  }

  private async load(id: string) {
    const response = await this.fetcher('https://i.ytimg.com/vi/' + id + '/default.jpg', {
      redirect: 'error', signal: AbortSignal.timeout(8_000), credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    const cap = 128 * 1024;
    if (!response.ok || response.headers.get('content-type')?.split(';', 1)[0] !== 'image/jpeg' ||
        Number(response.headers.get('content-length')) > cap) {
      await response.body?.cancel().catch(() => {});
      return;
    }
    const reader = response.body?.getReader();
    if (!reader) return;
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > cap) return;
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks);
      return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? bytes : undefined;
    } finally { await reader.cancel().catch(() => {}); }
  }
}
