/** Asks Supabase Auth's public settings whether the Google provider is on. Any failure counts as off, so no dead button is shown. */
export async function googleSignInEnabled(url: string | undefined, key: string | undefined, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!url || !key) return false;
  try {
    const res = await fetcher(`${url.replace(/\/+$/, "")}/auth/v1/settings`, { headers: { apikey: key } });
    if (!res.ok) return false;
    const body = (await res.json()) as { external?: { google?: unknown } };
    return body.external?.google === true;
  } catch {
    return false;
  }
}
