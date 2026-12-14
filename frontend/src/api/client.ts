import type { ApiError, ApiResponse, DatasetsData, QueryResponseData, ResponseMeta } from '../types';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiCallError extends Error {
  constructor(public readonly apiError: ApiError) {
    super(apiError.message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<{ data: T; meta: ResponseMeta }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json' } });
  } catch {
    throw new ApiCallError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check that the backend is running.' });
  }
  let body: ApiResponse<T>;
  try {
    body = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiCallError({ code: 'BAD_RESPONSE', message: `Unexpected response from server (HTTP ${res.status}).` });
  }
  if (!body.ok) throw new ApiCallError(body.error);
  return { data: body.data, meta: body.meta };
}

export const askQuestion = (question: string, previousSpec?: unknown) =>
  request<QueryResponseData>('/api/query', {
    method: 'POST',
    body: JSON.stringify(previousSpec === undefined ? { question } : { question, previousSpec }),
  });

export const getDatasets = () => request<DatasetsData>('/api/datasets');
