import { buildDeliveryUrl } from '@cloudmedia/shared';
import type { DocsValues } from '../docs-values';
import { code, SDK_CLIENT_NOTE, type Snippet } from './common';

export function privateReportUrl(v: DocsValues): string {
  return buildDeliveryUrl({ ...v.delivery, category: 'DOCUMENT', publicId: 'reports/q3-results', extension: 'pdf' });
}

/** Server-side signing of a delivery URL with an API key/secret. */
export function signedDeliverySnippets(v: DocsValues): Snippet[] {
  const url = privateReportUrl(v);
  return [
    {
      lang: 'javascript',
      label: 'Node.js',
      code: code`
        import crypto from 'node:crypto';

        // sig = base64url(HMAC_SHA256(api_secret, "<api_key>\\n<path>\\n<exp>"))
        function signDeliveryUrl(url, apiKey, apiSecret, expiresInSeconds = 3600) {
          const signed = new URL(url);
          const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
          const sig = crypto
            .createHmac('sha256', apiSecret)
            .update(apiKey + '\\n' + signed.pathname + '\\n' + exp)
            .digest('base64url');
          signed.searchParams.set('exp', String(exp));
          signed.searchParams.set('sig', sig);
          signed.searchParams.set('key', apiKey);
          return signed.toString();
        }

        const link = signDeliveryUrl(
          '${url}',
          process.env.CLOUDMEDIA_API_KEY,
          process.env.CLOUDMEDIA_API_SECRET,
          600,
        );
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE} (server-side: needs the API secret)
        const link = await cm.signedUrl('reports/q3-results', { category: 'document', format: 'pdf', expiresIn: 600 });

        // Transformations are covered by the signature too
        const preview = await cm.signedUrl('reports/q3-results', { category: 'document', format: 'png', page: 1, width: 800, expiresIn: 600 });
      `,
    },
    {
      lang: 'python',
      code: code`
        import base64
        import hashlib
        import hmac
        import os
        import time
        from urllib.parse import urlencode, urlsplit


        def sign_delivery_url(url: str, api_key: str, api_secret: str, expires_in: int = 3600) -> str:
            exp = int(time.time()) + expires_in
            path = urlsplit(url).path
            digest = hmac.new(api_secret.encode(), f"{api_key}\\n{path}\\n{exp}".encode(), hashlib.sha256).digest()
            sig = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
            return f"{url}?{urlencode({'exp': exp, 'sig': sig, 'key': api_key})}"


        link = sign_delivery_url(
            "${url}",
            os.environ["CLOUDMEDIA_API_KEY"],
            os.environ["CLOUDMEDIA_API_SECRET"],
            600,
        )
      `,
    },
    {
      lang: 'php',
      code: code`
        <?php
        function sign_delivery_url(string $url, string $apiKey, string $apiSecret, int $expiresIn = 3600): string
        {
            $exp = time() + $expiresIn;
            $path = parse_url($url, PHP_URL_PATH);
            $digest = hash_hmac('sha256', $apiKey . "\\n" . $path . "\\n" . $exp, $apiSecret, true);
            $sig = rtrim(strtr(base64_encode($digest), '+/', '-_'), '=');
            return $url . '?' . http_build_query(['exp' => $exp, 'sig' => $sig, 'key' => $apiKey]);
        }

        $link = sign_delivery_url('${url}', getenv('CLOUDMEDIA_API_KEY'), getenv('CLOUDMEDIA_API_SECRET'), 600);
      `,
    },
  ];
}

export function responsiveImageSnippet(v: DocsValues): string {
  const at = (w: number) => buildDeliveryUrl({ ...v.delivery, category: 'IMAGE', publicId: 'products/red-sneaker', extension: 'jpg', transformation: `w_${w},c_limit,q_auto,f_auto` });
  return code`
    <img
      src="${at(800)}"
      srcset="${at(400)} 400w,
              ${at(800)} 800w,
              ${at(1600)} 1600w"
      sizes="(max-width: 640px) 100vw, 640px"
      alt="Red sneaker"
      loading="lazy"
    />
  `;
}

export function hlsSnippet(v: DocsValues): string {
  const master = buildDeliveryUrl({ ...v.delivery, category: 'VIDEO', publicId: 'promo/launch', extension: 'm3u8' });
  const poster = buildDeliveryUrl({ ...v.delivery, category: 'VIDEO', publicId: 'promo/launch', extension: 'jpg', transformation: 'w_1280,so_2' });
  return code`
    import Hls from 'hls.js'; // npm install hls.js

    const video = document.querySelector('video');
    const src = '${master}';
    video.poster = '${poster}'; // frame at 2 s as a JPEG

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src; // Safari and iOS play HLS natively
    } else if (Hls.isSupported()) {
      const hls = new Hls();
      hls.loadSource(src);
      hls.attachMedia(video);
    }
  `;
}
