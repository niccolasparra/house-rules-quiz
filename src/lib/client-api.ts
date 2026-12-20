/** Browser-side fetch to our own API, unwrapping the `{ error: { code, message } }` shape. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

export async function apiCall<T>(url: string, method: "GET" | "POST" | "PUT", body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data: json as T };
    return {
      ok: false,
      code: json?.error?.code ?? `HTTP_${res.status}`,
      message: json?.error?.message ?? `Request failed (${res.status})`,
    };
  } catch {
    return { ok: false, code: "NETWORK", message: "No connection. Your last answers may not be saved; try again." };
  }
}
