import { buildDeliveryUrl } from '@cloudmedia/shared';
import type { DocsValues } from '../docs-values';
import { code, CURL_AUTH, jsPreamble, phpPreamble, pyPreamble, sdkPreamble, type Snippet } from './common';

export function envSnippet(v: DocsValues): string {
  return code`
    export CLOUDMEDIA_API_URL="${v.apiUrl}"
    export CLOUDMEDIA_MEDIA_URL="${v.mediaUrl}"
    export CLOUDMEDIA_CLOUD_NAME="${v.cloudName}"
    export CLOUDMEDIA_API_KEY="<api_key>"
    export CLOUDMEDIA_API_SECRET="<api_secret>"   # keep it on the server
  `;
}

export function firstUploadSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        curl -X POST "${v.apiBase}/upload" \\
          ${CURL_AUTH} \\
          -F "file=@sneaker.jpg" \\
          -F "folder=products" \\
          -F "publicId=red-sneaker"
      `,
    },
    {
      lang: 'javascript',
      code: code`
        import { readFile } from 'node:fs/promises';

        ${jsPreamble(v)}

        const form = new FormData();
        form.append('file', new Blob([await readFile('sneaker.jpg')]), 'sneaker.jpg');
        form.append('folder', 'products');
        form.append('publicId', 'red-sneaker');

        const res = await fetch(API + '/upload', { method: 'POST', headers: { Authorization: AUTH }, body: form });
        const asset = await res.json();
        if (!res.ok) throw new Error(asset.message);
        console.log(asset.publicId, asset.url); // products/red-sneaker, permanent URL when PUBLIC
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${sdkPreamble(v)}

        const asset = await cm.upload('./sneaker.jpg', { folder: 'products', publicId: 'red-sneaker' });
        console.log(asset.publicId, asset.url);

        // Delivery URL with an on-the-fly transformation (no network call):
        cm.url(asset.publicId, { category: 'image', width: 600, crop: 'fill', format: 'webp' });
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        with open("sneaker.jpg", "rb") as f:
            res = requests.post(
                f"{API}/upload",
                auth=AUTH,
                files={"file": ("sneaker.jpg", f)},
                data={"folder": "products", "publicId": "red-sneaker"},
                timeout=120,
            )
        res.raise_for_status()
        asset = res.json()
        print(asset["publicId"], asset["url"])
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $response = $client->post('upload', [
            'multipart' => [
                ['name' => 'file', 'contents' => fopen('sneaker.jpg', 'r'), 'filename' => 'sneaker.jpg'],
                ['name' => 'folder', 'contents' => 'products'],
                ['name' => 'publicId', 'contents' => 'red-sneaker'],
            ],
        ]);
        $asset = json_decode((string) $response->getBody(), true);
        echo $asset['publicId'], ' ', $asset['url'], PHP_EOL;
      `,
    },
  ];
}

export function quickStartUrls(v: DocsValues): { original: string; transformed: string } {
  return {
    original: buildDeliveryUrl({ ...v.delivery, category: 'IMAGE', publicId: 'products/red-sneaker', extension: 'jpg' }),
    transformed: buildDeliveryUrl({ ...v.delivery, category: 'IMAGE', publicId: 'products/red-sneaker', extension: 'webp', transformation: 'w_600,c_fill' }),
  };
}

export function sampleAssetJson(v: DocsValues): string {
  const url = quickStartUrls(v).original;
  return JSON.stringify(
    {
      id: '0193c1d4-5f6e-7a8b-9c0d-1e2f3a4b5c6d',
      projectId: v.projectId,
      publicId: 'products/red-sneaker',
      filename: 'sneaker.jpg',
      format: 'jpg',
      category: 'IMAGE',
      size: 245_811,
      width: 2400,
      height: 1600,
      status: 'READY',
      access: 'PUBLIC',
      version: 1,
      tags: [],
      folderPath: 'products',
      url,
      outcome: 'created',
      '…': '…',
    },
    null,
    2,
  );
}
