export async function postDeal(path: string, body: unknown) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data) return { ok: true as const, data };
    return { ok: false as const, code: data?.code ?? null, data };
  } catch {
    return { ok: false as const, code: null, data: null };
  }
}
