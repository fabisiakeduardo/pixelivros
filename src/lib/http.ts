export interface HttpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  /** Objeto serializado como JSON. */
  body?: unknown;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  /** Corpo parseado (JSON) ou texto cru; undefined quando vazio. */
  body: unknown;
}

export const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Wrapper mínimo sobre fetch com timeout via AbortController.
 * Não lança em status de erro — o chamador decide como mapear.
 * Abort/timeout e falhas de rede propagam como exceção do fetch.
 */
export async function httpRequest(
  url: string,
  options: HttpRequestOptions = {},
): Promise<HttpResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    return { status: response.status, body: parseBody(await response.text()) };
  } finally {
    clearTimeout(timeout);
  }
}

function parseBody(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
