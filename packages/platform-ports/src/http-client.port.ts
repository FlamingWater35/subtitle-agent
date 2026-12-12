export interface HttpRequestInit {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface HttpResponseLike {
  status: number;
  headers: Record<string, string>;
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
}

/**
 * HTTP boundary. Desktop can route through a native client to bypass WebView CORS;
 * the browser uses fetch. Providers only see this interface, never `window.fetch`.
 */
export interface HttpClientPort {
  request(url: string, init?: HttpRequestInit): Promise<HttpResponseLike>;
  stream?(url: string, init?: HttpRequestInit): AsyncIterable<Uint8Array>;
}

export interface ProviderProbeResult {
  ok: boolean;
  vision: boolean;
  toolCalling: boolean;
  message: string;
  latencyMs: number;
}