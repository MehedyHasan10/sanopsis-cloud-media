import type { DocsValues } from '../docs-values';

export type CodeLang = 'curl' | 'javascript' | 'sdk' | 'python' | 'php' | 'bash' | 'json' | 'html' | 'text';

export interface Snippet {
  lang: CodeLang;
  code: string;
  /** Overrides the tab label (e.g. "Node.js"). */
  label?: string;
}

/**
 * Tagged template for code samples: strips the common indentation of the literal lines (so samples
 * can be indented in source) and trims the surrounding blank lines. Interpolated values are inserted
 * verbatim. Remember that template escapes apply: write `\\n` for a literal backslash-n, `\${` for a
 * literal "${" and "\`" for a backtick.
 */
export function code(strings: TemplateStringsArray, ...values: Array<string | number>): string {
  let min = Number.POSITIVE_INFINITY;
  for (const part of strings) {
    for (const line of part.split('\n').slice(1)) {
      if (!line.trim()) continue;
      min = Math.min(min, line.length - line.trimStart().length);
    }
  }
  const indent = Number.isFinite(min) ? min : 0;
  const strip = new RegExp(`\\n[ ]{0,${indent}}`, 'g');
  const parts = strings.map((part) => part.replace(strip, '\n'));
  let out = parts[0] ?? '';
  values.forEach((value, i) => {
    out += String(value) + (parts[i + 1] ?? '');
  });
  return out.replace(/^\s*\n/, '').replace(/\s+$/, '');
}

/** Node.js (18+) fetch preamble: API base and HTTP Basic credentials from the environment. */
export function jsPreamble(v: DocsValues): string {
  return code`
    const API = '${v.apiBase}';
    const AUTH = 'Basic ' + Buffer.from(process.env.CLOUDMEDIA_API_KEY + ':' + process.env.CLOUDMEDIA_API_SECRET).toString('base64');
  `;
}

export function pyPreamble(v: DocsValues): string {
  return code`
    import os

    import requests

    API = "${v.apiBase}"
    AUTH = (os.environ["CLOUDMEDIA_API_KEY"], os.environ["CLOUDMEDIA_API_SECRET"])  # HTTP Basic
  `;
}

export function phpPreamble(v: DocsValues): string {
  return code`
    <?php
    require 'vendor/autoload.php'; // composer require guzzlehttp/guzzle

    $client = new GuzzleHttp\\Client([
        'base_uri' => '${v.apiBase}/',
        'auth' => [getenv('CLOUDMEDIA_API_KEY'), getenv('CLOUDMEDIA_API_SECRET')],
    ]);
  `;
}

export function sdkPreamble(v: DocsValues): string {
  return code`
    import { CloudMedia } from '@cloudmedia/sdk';

    const cm = new CloudMedia({
      apiUrl: '${v.apiUrl}',
      mediaUrl: '${v.mediaUrl}',
      cloudName: '${v.cloudName}',
      apiKey: process.env.CLOUDMEDIA_API_KEY,
      apiSecret: process.env.CLOUDMEDIA_API_SECRET, // server-side only
    });
  `;
}

/** Shown at the top of SDK samples that reuse the client from the quick start. */
export const SDK_CLIENT_NOTE = '// `cm` is the CloudMedia client from the Quick start';

export const CURL_AUTH = '-u "$CLOUDMEDIA_API_KEY:$CLOUDMEDIA_API_SECRET"';
