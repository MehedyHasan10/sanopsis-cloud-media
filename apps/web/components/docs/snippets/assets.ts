import type { DocsValues } from '../docs-values';
import { code, CURL_AUTH, jsPreamble, phpPreamble, pyPreamble, SDK_CLIENT_NOTE, type Snippet } from './common';

export function listAssetsSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        curl -G "${v.apiBase}/assets" \\
          ${CURL_AUTH} \\
          --data-urlencode "folder=products" \\
          --data-urlencode "recursive=true" \\
          --data-urlencode "tags=shoes,red" \\
          --data-urlencode "category=IMAGE" \\
          --data-urlencode "sort=createdAt" \\
          --data-urlencode "order=desc" \\
          --data-urlencode "pageSize=50"
        # → { "items": [AssetDto, …], "total": …, "page": 1, "pageSize": 50, "totalPages": … }
      `,
    },
    {
      lang: 'javascript',
      code: code`
        ${jsPreamble(v)}

        const query = new URLSearchParams({
          folder: 'products',
          recursive: 'true',
          tags: 'shoes,red', // every tag must match
          category: 'IMAGE',
          sort: 'createdAt',
          order: 'desc',
          page: '1',
          pageSize: '50',
        });
        const res = await fetch(API + '/assets?' + query, { headers: { Authorization: AUTH } });
        const { items, total, totalPages } = await res.json();
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const page = await cm.assets.list({ folder: 'products', recursive: true, tags: ['shoes', 'red'], category: 'IMAGE', pageSize: 50 });

        // Or walk every page lazily
        for await (const asset of cm.assets.iterate({ q: 'sneaker', trash: false })) {
          console.log(asset.publicId);
        }
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        params = {"folder": "products", "recursive": "true", "tags": "shoes,red", "category": "IMAGE", "sort": "createdAt", "order": "desc", "pageSize": 50}
        res = requests.get(f"{API}/assets", params=params, auth=AUTH, timeout=30)
        res.raise_for_status()
        page = res.json()
        for asset in page["items"]:
            print(asset["publicId"], asset["size"])
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $page = json_decode((string) $client->get('assets', ['query' => [
            'folder' => 'products',
            'recursive' => 'true',
            'tags' => 'shoes,red',
            'category' => 'IMAGE',
            'pageSize' => 50,
        ]])->getBody(), true);
        foreach ($page['items'] as $asset) {
            echo $asset['publicId'], PHP_EOL;
        }
      `,
    },
  ];
}

export function updateAssetSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        # Rename / re-id, retag, describe or change access (only the fields you send change)
        curl -X PATCH "${v.apiBase}/assets/<asset_id>" \\
          ${CURL_AUTH} \\
          -H "Content-Type: application/json" \\
          -d '{"publicId":"products/sneakers/red","tags":["shoes","red","sale"],"altText":"Red sneaker, side view","access":"PUBLIC"}'

        # Recycle bin: delete, restore, or delete permanently
        curl -X DELETE "${v.apiBase}/assets/<asset_id>" ${CURL_AUTH}
        curl -X POST "${v.apiBase}/assets/<asset_id>/restore" ${CURL_AUTH}
        curl -X DELETE "${v.apiBase}/assets/<asset_id>?permanent=true" ${CURL_AUTH}
      `,
    },
    {
      lang: 'javascript',
      code: code`
        ${jsPreamble(v)}

        const assetId = '<asset_id>';
        const res = await fetch(API + '/assets/' + assetId, {
          method: 'PATCH',
          headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
          body: JSON.stringify({ publicId: 'products/sneakers/red', tags: ['shoes', 'red', 'sale'], altText: 'Red sneaker, side view' }),
        });
        const updated = await res.json();

        await fetch(API + '/assets/' + assetId, { method: 'DELETE', headers: { Authorization: AUTH } }); // to the recycle bin
        await fetch(API + '/assets/' + assetId + '/restore', { method: 'POST', headers: { Authorization: AUTH } });
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const assetId = '<asset_id>';
        await cm.assets.update(assetId, { publicId: 'products/sneakers/red', tags: ['shoes', 'red', 'sale'], altText: 'Red sneaker, side view' });
        await cm.assets.publish(assetId); // access PUBLIC (unpublish() revokes it and purges caches)
        await cm.assets.delete(assetId); // recycle bin
        await cm.assets.restore(assetId);
        await cm.assets.purge(assetId); // permanent
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        asset_id = "<asset_id>"
        res = requests.patch(
            f"{API}/assets/{asset_id}",
            auth=AUTH,
            json={"publicId": "products/sneakers/red", "tags": ["shoes", "red", "sale"], "altText": "Red sneaker, side view"},
            timeout=30,
        )
        res.raise_for_status()

        requests.delete(f"{API}/assets/{asset_id}", auth=AUTH, timeout=30).raise_for_status()  # recycle bin
        requests.post(f"{API}/assets/{asset_id}/restore", auth=AUTH, timeout=30).raise_for_status()
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $assetId = '<asset_id>';
        $client->patch("assets/$assetId", ['json' => [
            'publicId' => 'products/sneakers/red',
            'tags' => ['shoes', 'red', 'sale'],
            'altText' => 'Red sneaker, side view',
        ]]);
        $client->delete("assets/$assetId");             // recycle bin
        $client->post("assets/$assetId/restore");
        $client->delete("assets/$assetId", ['query' => ['permanent' => 'true']]);
      `,
    },
  ];
}

export function versionSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        # Replace the file: same public id and URL, new version (old versions are kept)
        curl -X PUT "${v.apiBase}/assets/<asset_id>/file" \\
          ${CURL_AUTH} \\
          -F "file=@sneaker-v2.jpg" \\
          -F "comment=Color corrected"

        # History, and roll back (the old content becomes a new current version)
        curl "${v.apiBase}/assets/<asset_id>/versions" ${CURL_AUTH}
        curl -X POST "${v.apiBase}/assets/<asset_id>/versions/1/restore" ${CURL_AUTH}
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const assetId = '<asset_id>';
        await cm.assets.replaceFile(assetId, './sneaker-v2.jpg', { comment: 'Color corrected' });
        const versions = await cm.assets.versions(assetId); // [{ version, size, sha256, current, comment, … }]
        await cm.assets.restoreVersion(assetId, 1);
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        asset_id = "<asset_id>"
        with open("sneaker-v2.jpg", "rb") as f:
            requests.put(
                f"{API}/assets/{asset_id}/file", auth=AUTH, files={"file": ("sneaker-v2.jpg", f)}, data={"comment": "Color corrected"}, timeout=300
            ).raise_for_status()

        versions = requests.get(f"{API}/assets/{asset_id}/versions", auth=AUTH, timeout=30).json()
        requests.post(f"{API}/assets/{asset_id}/versions/1/restore", auth=AUTH, timeout=30).raise_for_status()
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $assetId = '<asset_id>';
        $client->put("assets/$assetId/file", ['multipart' => [
            ['name' => 'file', 'contents' => fopen('sneaker-v2.jpg', 'r'), 'filename' => 'sneaker-v2.jpg'],
            ['name' => 'comment', 'contents' => 'Color corrected'],
        ]]);
        $versions = json_decode((string) $client->get("assets/$assetId/versions")->getBody(), true);
        $client->post("assets/$assetId/versions/1/restore");
      `,
    },
  ];
}

export function shareSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        # Revocable share link: 7 days, at most 20 downloads, password protected
        curl -X POST "${v.apiBase}/assets/<asset_id>/share" \\
          ${CURL_AUTH} \\
          -H "Content-Type: application/json" \\
          -d '{"expiresIn":604800,"maxDownloads":20,"password":"spring-preview","allowDownload":true}'
        # → { "id": "<share_id>", "url": "${v.mediaUrl}/s/…", "expiresAt": "…", … }
        # Revoke: DELETE /shares/<share_id>

        # Expiring signed delivery URL (also works for SIGNED and PRIVATE assets)
        curl -X POST "${v.apiBase}/assets/<asset_id>/signed-url" \\
          ${CURL_AUTH} \\
          -H "Content-Type: application/json" \\
          -d '{"expiresIn":3600,"transformation":"w_800,f_webp"}'
        # → { "url": "…?exp=…&sig=…", "expiresAt": "…" }
      `,
    },
    {
      lang: 'javascript',
      code: code`
        ${jsPreamble(v)}

        const assetId = '<asset_id>';
        const share = await (
          await fetch(API + '/assets/' + assetId + '/share', {
            method: 'POST',
            headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
            body: JSON.stringify({ expiresIn: 7 * 86400, maxDownloads: 20, allowDownload: true }),
          })
        ).json();

        const signed = await (
          await fetch(API + '/assets/' + assetId + '/signed-url', {
            method: 'POST',
            headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
            body: JSON.stringify({ expiresIn: 3600, transformation: 'w_800,f_webp' }),
          })
        ).json();
        console.log(share.url, signed.url, signed.expiresAt);
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const share = await cm.assets.share('<asset_id>', { expiresIn: 7 * 86400, maxDownloads: 20, password: 'spring-preview' });
        const { url, expiresAt } = await cm.assets.signedUrl('<asset_id>', { expiresIn: 3600, transformation: 'w_800,f_webp' });
        await cm.assets.revokeShare(share.id);
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        asset_id = "<asset_id>"
        share = requests.post(
            f"{API}/assets/{asset_id}/share", auth=AUTH, json={"expiresIn": 7 * 86400, "maxDownloads": 20, "allowDownload": True}, timeout=30
        ).json()
        signed = requests.post(
            f"{API}/assets/{asset_id}/signed-url", auth=AUTH, json={"expiresIn": 3600, "transformation": "w_800,f_webp"}, timeout=30
        ).json()
        print(share["url"], signed["url"])
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $assetId = '<asset_id>';
        $share = json_decode((string) $client->post("assets/$assetId/share", [
            'json' => ['expiresIn' => 7 * 86400, 'maxDownloads' => 20, 'allowDownload' => true],
        ])->getBody(), true);
        $signed = json_decode((string) $client->post("assets/$assetId/signed-url", [
            'json' => ['expiresIn' => 3600, 'transformation' => 'w_800,f_webp'],
        ])->getBody(), true);
        echo $share['url'], PHP_EOL, $signed['url'], PHP_EOL;
      `,
    },
  ];
}
