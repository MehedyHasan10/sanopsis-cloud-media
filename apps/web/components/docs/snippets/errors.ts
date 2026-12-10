import type { DocsValues } from '../docs-values';
import { code, jsPreamble, type Snippet } from './common';

export const ERROR_ENVELOPE = JSON.stringify(
  {
    statusCode: 429,
    error: 'Too Many Requests',
    message: 'API key rate limit exceeded',
    requestId: '8f14e45f-ceea-467f-a8e5-1b2c3d4e5f60',
    details: { limit: 1200, retryAfterSeconds: 17 },
  },
  null,
  2,
);

export function retrySnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'javascript',
      code: code`
        ${jsPreamble(v)}

        // Retries 429 (rate limited) and 503 (maintenance / busy) responses with the server's hint.
        async function withRetry(send, attempts = 5) {
          for (let attempt = 1; ; attempt++) {
            const res = await send();
            if ((res.status !== 429 && res.status !== 503) || attempt === attempts) return res;
            const body = await res.clone().json().catch(() => ({}));
            const seconds = (body.details?.retryAfterSeconds ?? Number(res.headers.get('Retry-After'))) || 2 ** attempt;
            await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
          }
        }

        const res = await withRetry(() => fetch(API + '/assets?pageSize=100', { headers: { Authorization: AUTH } }));
        const body = await res.json();
        if (!res.ok) throw new Error(body.message + ' (request ' + body.requestId + ')');
      `,
    },
    {
      lang: 'sdk',
      code: code`
        import { CloudMedia, RateLimitError, CloudMediaApiError } from '@cloudmedia/sdk';

        // The SDK retries 429 / 5xx / network errors itself (maxRetries, default 2) and honours Retry-After.
        const cm = CloudMedia.fromEnv({ maxRetries: 4 });

        try {
          await cm.assets.list({ pageSize: 100 });
        } catch (err) {
          if (err instanceof RateLimitError) console.warn('Still rate limited after retries');
          else if (err instanceof CloudMediaApiError) console.error(err.statusCode, err.message, err.requestId);
          else throw err;
        }
      `,
    },
    {
      lang: 'python',
      code: code`
        import os
        import time

        import requests

        API = "${v.apiBase}"
        AUTH = (os.environ["CLOUDMEDIA_API_KEY"], os.environ["CLOUDMEDIA_API_SECRET"])


        def request_with_retry(method: str, url: str, attempts: int = 5, **kwargs) -> requests.Response:
            for attempt in range(1, attempts + 1):
                res = requests.request(method, url, auth=AUTH, timeout=30, **kwargs)
                if res.status_code not in (429, 503) or attempt == attempts:
                    return res
                try:
                    wait = (res.json().get("details") or {}).get("retryAfterSeconds")
                except ValueError:
                    wait = None
                time.sleep(wait or 2**attempt)


        res = request_with_retry("GET", f"{API}/assets", params={"pageSize": 100})
        if not res.ok:
            error = res.json()
            raise RuntimeError(f"{error['message']} (request {error.get('requestId')})")
      `,
    },
  ];
}
