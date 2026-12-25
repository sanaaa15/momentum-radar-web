// This route serves only the public NSE contract catalogue. It never accepts
// a caller-supplied URL or forwards request headers, cookies or credentials.
export async function onRequestGet() {
  const url = 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';
  try {
    const result = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25000) });
    if (!result.ok || !result.body || !/gzip|octet-stream|json/i.test(result.headers.get('content-type'))) {
      return new Response('Catalogue unavailable', { status: 502 });
    }
    return new Response(result.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'public, max-age=900',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch {
    return new Response('Catalogue unavailable', { status: 502 });
  }
}
