import type { DocsValues } from '../docs-values';
import { code, jsPreamble, phpPreamble, pyPreamble, SDK_CLIENT_NOTE, type Snippet } from './common';

export function apiKeySnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        # HTTP Basic: base64(api_key:api_secret) — curl builds the header for you
        curl "${v.apiBase}/assets?pageSize=5" -u "$CLOUDMEDIA_API_KEY:$CLOUDMEDIA_API_SECRET"

        # Equivalent bearer form
        curl "${v.apiBase}/assets?pageSize=5" \\
          -H "Authorization: Bearer $CLOUDMEDIA_API_KEY:$CLOUDMEDIA_API_SECRET"
      `,
    },
    {
      lang: 'javascript',
      code: code`
        ${jsPreamble(v)}

        const res = await fetch(API + '/assets?pageSize=5', { headers: { Authorization: AUTH } });
        const page = await res.json();
        if (!res.ok) throw new Error(page.message);
        console.log(page.total, page.items.map((asset) => asset.publicId));
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const page = await cm.assets.list({ pageSize: 5 });
        console.log(page.total, page.items.map((asset) => asset.publicId));
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        res = requests.get(f"{API}/assets", params={"pageSize": 5}, auth=AUTH, timeout=30)
        res.raise_for_status()
        page = res.json()
        print(page["total"], [asset["publicId"] for asset in page["items"]])
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $page = json_decode((string) $client->get('assets', ['query' => ['pageSize' => 5]])->getBody(), true);
        echo $page['total'], PHP_EOL;
      `,
    },
  ];
}

export function sessionSnippet(v: DocsValues): string {
  return code`
    # Dashboard sessions: a 15-minute access token (JWT) from POST /auth/login, renewed with an
    # HttpOnly refresh cookie. Project-scoped calls name the project explicitly:
    curl "${v.apiBase}/assets?projectId=${v.projectId}" \\
      -H "Authorization: Bearer <access_token>"

    # …or with a header
    curl "${v.apiBase}/assets" \\
      -H "Authorization: Bearer <access_token>" \\
      -H "X-Project-Id: ${v.projectId}"
  `;
}

/** Server-side computation of a Cloudinary-style upload signature. */
export function signUploadSnippets(): Snippet[] {
  return [
    {
      lang: 'javascript',
      label: 'Node.js',
      code: code`
        import crypto from 'node:crypto';

        // Runs on YOUR server. Send every value exactly as it will be posted (strings).
        function signUpload(params, apiKey, apiSecret) {
          const fields = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
          const payload = Object.keys(fields)
            .filter((key) => fields[key] !== undefined && fields[key] !== '' && !['file', 'api_key', 'signature'].includes(key))
            .sort()
            .map((key) => key + '=' + fields[key])
            .join('&');
          const signature = crypto.createHmac('sha256', apiSecret).update(payload).digest('hex');
          return { ...fields, api_key: apiKey, signature };
        }

        const signed = signUpload(
          { folder: 'avatars', tags: 'user,profile' },
          process.env.CLOUDMEDIA_API_KEY,
          process.env.CLOUDMEDIA_API_SECRET,
        );
        // → { folder, tags, timestamp, api_key, signature }: return these fields to the browser
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE} (server-side)
        const signed = await cm.signUploadParams({ folder: 'avatars', tags: ['user', 'profile'] });
        // → { folder: 'avatars', tags: 'user,profile', timestamp, api_key, signature }
      `,
    },
    {
      lang: 'python',
      code: code`
        import hashlib
        import hmac
        import os
        import time


        def sign_upload(params: dict, api_key: str, api_secret: str) -> dict:
            fields = {**params, "timestamp": str(int(time.time()))}
            payload = "&".join(
                f"{key}={fields[key]}"
                for key in sorted(fields)
                if fields[key] not in (None, "") and key not in ("file", "api_key", "signature")
            )
            signature = hmac.new(api_secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
            return {**fields, "api_key": api_key, "signature": signature}


        signed = sign_upload(
            {"folder": "avatars", "tags": "user,profile"},
            os.environ["CLOUDMEDIA_API_KEY"],
            os.environ["CLOUDMEDIA_API_SECRET"],
        )
      `,
    },
    {
      lang: 'php',
      code: code`
        <?php
        function sign_upload(array $params, string $apiKey, string $apiSecret): array
        {
            $fields = $params;
            $fields['timestamp'] = (string) time();
            $signed = [];
            foreach ($fields as $key => $value) {
                if ($value === null || $value === '' || in_array($key, ['file', 'api_key', 'signature'], true)) {
                    continue;
                }
                $signed[$key] = (string) $value;
            }
            ksort($signed, SORT_STRING);
            $pairs = [];
            foreach ($signed as $key => $value) {
                $pairs[] = $key . '=' . $value;
            }
            $fields['api_key'] = $apiKey;
            $fields['signature'] = hash_hmac('sha256', implode('&', $pairs), $apiSecret);
            return $fields;
        }

        $signed = sign_upload(['folder' => 'avatars', 'tags' => 'user,profile'], getenv('CLOUDMEDIA_API_KEY'), getenv('CLOUDMEDIA_API_SECRET'));
      `,
    },
  ];
}

/** Browser side of a signed upload: post the signed fields + the file, no Authorization header. */
export function signedFormSnippet(v: DocsValues): string {
  return code`
    // Browser: \`signed\` comes from your server (see above). Post the fields unchanged.
    const form = new FormData();
    for (const [key, value] of Object.entries(signed)) form.append(key, value);
    form.append('file', fileInput.files[0]);

    const res = await fetch('${v.apiBase}/upload', { method: 'POST', body: form });
    const asset = await res.json();
    if (!res.ok) throw new Error(asset.message);
  `;
}
