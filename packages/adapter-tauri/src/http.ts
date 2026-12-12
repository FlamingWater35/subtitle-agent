import type {
  HttpClientPort,
  HttpRequestInit,
  HttpResponseLike,
} from '@subtitle-agent/platform-ports';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let nativeFetch: FetchLike | null = null;

async function resolveFetch(): Promise<FetchLike> {
  if (nativeFetch) return nativeFetch;
  try {
    const plugin = await import('@tauri-apps/plugin-http');
    nativeFetch = plugin.fetch as unknown as FetchLike;
    return nativeFetch;
  } catch {
    nativeFetch = globalThis.fetch.bind(globalThis);
    return nativeFetch;
  }
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key.toLowerCase()] = value;
  });
  return record;
}

/**
 * Routes provider calls through tauri-plugin-http, which bypasses WebView CORS and is
 * required for local Ollama/vLLM endpoints. Falls back to standard fetch in web builds.
 */
export class TauriHttpClient implements HttpClientPort {
  async request(url: string, init: HttpRequestInit = {}): Promise<HttpResponseLike> {
    if (!/^https?:\/\//i.test(url)) throw new Error('Only http(s) provider URLs are allowed.');
    const fetchImpl = await resolveFetch();
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new DOMException('Request timed out.', 'TimeoutError')),
      Math.max(1_000, init.timeoutMs ?? 90_000),
    );
    const onAbort = () => controller.abort(init.signal?.reason);
    init.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await fetchImpl(url, {
        method: init.method ?? 'GET',
        headers: init.headers,
        body: init.body as BodyInit | undefined,
        signal: controller.signal,
      });
      return {
        status: response.status,
        headers: headersToRecord(response.headers),
        body: response.body,
        text: () => response.text(),
        json: <T>() => response.json() as Promise<T>,
      };
    } catch (error) {
      if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (controller.signal.aborted) throw new Error(`The request to ${url} timed out.`);
      throw error;
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    }
  }
}