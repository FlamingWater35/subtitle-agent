import type {
  HttpClientPort,
  HttpRequestInit,
  HttpResponseLike,
} from '@subtitle-agent/platform-ports';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key.toLowerCase()] = value;
  });
  return record;
}

export class FetchHttpClient implements HttpClientPort {
  constructor(private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {}

  async request(url: string, init: HttpRequestInit = {}): Promise<HttpResponseLike> {
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('Only http(s) provider URLs are allowed.');
    }
    const controller = new AbortController();
    const timeoutMs = Math.max(1_000, init.timeoutMs ?? 90_000);
    const timer = setTimeout(() => controller.abort(new DOMException('Request timed out.', 'TimeoutError')), timeoutMs);
    const onAbort = () => controller.abort(init.signal?.reason);
    init.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await this.fetchImpl(url, {
        method: init.method ?? 'GET',
        headers: init.headers,
        body: init.body as BodyInit | undefined,
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
      });
      return {
        status: response.status,
        headers: headersToRecord(response.headers),
        body: response.body,
        text: () => response.text(),
        json: <T>() => response.json() as Promise<T>,
      };
    } catch (error) {
      if (controller.signal.aborted && init.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (controller.signal.aborted) {
        throw new Error(`The request to ${new URL(url).host} timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    }
  }

  async *stream(url: string, init: HttpRequestInit = {}): AsyncIterable<Uint8Array> {
    const response = await this.request(url, init);
    if (!response.body) return;
    const reader = response.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        if (value) yield value;
      }
    } finally {
      reader.releaseLock();
    }
  }
}