/** 调服务端接口：带上 token（页面地址里的 ?t=），出错时抛出带 status 的错误。 */
const token = new URLSearchParams(location.search).get('t') ?? sessionStorage.getItem('bs-token') ?? '';
sessionStorage.setItem('bs-token', token);

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-bs-token': token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({ error: response.statusText }));
  if (!response.ok) {
    throw new ApiError(response.status, (payload as { error?: string }).error ?? response.statusText);
  }
  return payload as T;
}

/** 带 token 的地址（结构图页面、SSE 不能设请求头）。 */
export const withToken = (path: string) => `${path}${path.includes('?') ? '&' : '?'}t=${encodeURIComponent(token)}`;

export function events(path: string, handlers: Record<string, (data: any) => void>): EventSource {
  const source = new EventSource(withToken(path));
  for (const [name, handler] of Object.entries(handlers)) {
    source.addEventListener(name, (event) => handler(JSON.parse((event as MessageEvent).data)));
  }
  return source;
}
