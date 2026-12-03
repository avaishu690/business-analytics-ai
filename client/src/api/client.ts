import type { ApiFailure, ApiResponse, ChatResult, DatasetsResponse } from '@cda/shared';

function networkFailure(message: string): ApiFailure {
  return { success: false, error: { code: 'NETWORK_ERROR', message }, meta: { requestId: 'client', durationMs: 0 } };
}

function isEnvelope<T>(body: unknown): body is ApiResponse<T> {
  return typeof body === 'object' && body !== null && 'success' in body && typeof body.success === 'boolean';
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * Typed fetch wrapper. Always resolves to the API envelope; network failures and non-JSON
 * responses become a NETWORK_ERROR envelope. Only aborts are re-thrown.
 */
export async function apiRequest<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {}): Promise<ApiResponse<T>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    return networkFailure('The API is unreachable. Check that the server is running and try again.');
  }

  const body: unknown = await response.json().catch(() => null);
  if (isEnvelope<T>(body)) return body;
  return networkFailure(`The API returned an unexpected response (HTTP ${response.status}). Is the server running?`);
}

export const api = {
  chat: (question: string, signal?: AbortSignal) =>
    apiRequest<ChatResult>('/chat', { method: 'POST', body: { question }, signal }),
  datasets: (signal?: AbortSignal) => apiRequest<DatasetsResponse>('/datasets', { signal }),
};
