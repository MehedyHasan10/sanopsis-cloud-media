import type { DocsValues } from '../docs-values';
import { code, CURL_AUTH, jsPreamble, phpPreamble, pyPreamble, SDK_CLIENT_NOTE, type Snippet } from './common';

export function singleUploadSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        # --form-string sends the value literally (curl gives ";" a special meaning in -F)
        curl -X POST "${v.apiBase}/upload" \\
          ${CURL_AUTH} \\
          -F "file=@summer-hero.png" \\
          -F "folder=marketing/2026" \\
          -F "tags=campaign,summer" \\
          -F "access=PUBLIC" \\
          -F "title=Summer campaign hero" \\
          --form-string "eager=w_400,h_400,c_fill;w_1200,f_webp"
      `,
    },
    {
      lang: 'javascript',
      code: code`
        import { readFile } from 'node:fs/promises';

        ${jsPreamble(v)}

        const form = new FormData();
        form.append('folder', 'marketing/2026');
        form.append('tags', 'campaign,summer');
        form.append('access', 'PUBLIC');
        form.append('title', 'Summer campaign hero');
        form.append('eager', 'w_400,h_400,c_fill;w_1200,f_webp');
        form.append('file', new Blob([await readFile('summer-hero.png')]), 'summer-hero.png');

        const res = await fetch(API + '/upload', { method: 'POST', headers: { Authorization: AUTH }, body: form });
        const asset = await res.json();
        if (!res.ok) throw new Error(asset.message);
        // 201: READY · 202: still being scanned (poll GET /assets/:id) · 200: existing duplicate returned
        console.log(res.status, asset.status, asset.publicId);
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const asset = await cm.upload('./summer-hero.png', {
          folder: 'marketing/2026',
          tags: ['campaign', 'summer'],
          access: 'PUBLIC',
          title: 'Summer campaign hero',
          eager: ['w_400,h_400,c_fill', 'w_1200,f_webp'],
        });
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        with open("summer-hero.png", "rb") as f:
            res = requests.post(
                f"{API}/upload",
                auth=AUTH,
                files={"file": ("summer-hero.png", f)},
                data={
                    "folder": "marketing/2026",
                    "tags": "campaign,summer",
                    "access": "PUBLIC",
                    "title": "Summer campaign hero",
                    "eager": "w_400,h_400,c_fill;w_1200,f_webp",
                },
                timeout=300,
            )
        res.raise_for_status()
        asset = res.json()
        print(res.status_code, asset["status"], asset["publicId"])
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $response = $client->post('upload', [
            'multipart' => [
                ['name' => 'file', 'contents' => fopen('summer-hero.png', 'r'), 'filename' => 'summer-hero.png'],
                ['name' => 'folder', 'contents' => 'marketing/2026'],
                ['name' => 'tags', 'contents' => 'campaign,summer'],
                ['name' => 'access', 'contents' => 'PUBLIC'],
                ['name' => 'title', 'contents' => 'Summer campaign hero'],
                ['name' => 'eager', 'contents' => 'w_400,h_400,c_fill;w_1200,f_webp'],
            ],
        ]);
        $asset = json_decode((string) $response->getBody(), true);
        echo $response->getStatusCode(), ' ', $asset['status'], ' ', $asset['publicId'], PHP_EOL;
      `,
    },
  ];
}

export function bulkUploadSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        curl -X POST "${v.apiBase}/upload/bulk" \\
          ${CURL_AUTH} \\
          -F "files=@look-1.jpg" \\
          -F "files=@look-2.jpg" \\
          -F "files=@look-3.jpg" \\
          -F "folder=lookbook" \\
          -F "tags=fall"
      `,
    },
    {
      lang: 'javascript',
      code: code`
        import { readFile } from 'node:fs/promises';

        ${jsPreamble(v)}

        const form = new FormData();
        form.append('folder', 'lookbook');
        form.append('tags', 'fall');
        for (const name of ['look-1.jpg', 'look-2.jpg', 'look-3.jpg']) {
          form.append('files', new Blob([await readFile(name)]), name);
        }

        const res = await fetch(API + '/upload/bulk', { method: 'POST', headers: { Authorization: AUTH }, body: form });
        const { results } = await res.json();
        for (const result of results) console.log(result.filename, result.asset ? result.asset.publicId : result.error);
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        const { results } = await cm.uploadBulk(['./look-1.jpg', './look-2.jpg', './look-3.jpg'], {
          folder: 'lookbook',
          tags: ['fall'],
        });
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        names = ["look-1.jpg", "look-2.jpg", "look-3.jpg"]
        handles = [open(name, "rb") for name in names]
        try:
            res = requests.post(
                f"{API}/upload/bulk",
                auth=AUTH,
                files=[("files", (name, handle)) for name, handle in zip(names, handles)],
                data={"folder": "lookbook", "tags": "fall"},
                timeout=600,
            )
        finally:
            for handle in handles:
                handle.close()
        res.raise_for_status()
        for result in res.json()["results"]:
            print(result["filename"], result.get("asset", {}).get("publicId") or result.get("error"))
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $parts = [
            ['name' => 'folder', 'contents' => 'lookbook'],
            ['name' => 'tags', 'contents' => 'fall'],
        ];
        foreach (['look-1.jpg', 'look-2.jpg', 'look-3.jpg'] as $name) {
            $parts[] = ['name' => 'files', 'contents' => fopen($name, 'r'), 'filename' => $name];
        }
        $result = json_decode((string) $client->post('upload/bulk', ['multipart' => $parts])->getBody(), true);
        foreach ($result['results'] as $item) {
            echo $item['filename'], ': ', isset($item['asset']) ? $item['asset']['publicId'] : json_encode($item['error']), PHP_EOL;
        }
      `,
    },
  ];
}

/** Server side of a browser upload: create a short-lived upload token. */
export function presignSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        curl -X POST "${v.apiBase}/upload/presigned" \\
          ${CURL_AUTH} \\
          -H "Content-Type: application/json" \\
          -d '{"folder":"user-uploads","maxBytes":10485760,"allowedFormats":["jpg","png","webp"],"expiresIn":600}'
        # → { "token": "…", "expiresAt": "…", "uploadUrl": "${v.apiBase}/upload", "header": "X-Upload-Token" }
      `,
    },
    {
      lang: 'javascript',
      label: 'Node.js',
      code: code`
        ${jsPreamble(v)}

        // e.g. inside your own GET /api/upload-token route — authenticate YOUR user first.
        const res = await fetch(API + '/upload/presigned', {
          method: 'POST',
          headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            folder: 'user-uploads',
            maxBytes: 10 * 1024 * 1024,
            allowedFormats: ['jpg', 'png', 'webp'],
            expiresIn: 600, // seconds (30-3600)
          }),
        });
        const uploadToken = await res.json(); // { token, expiresAt, uploadUrl, header }
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE} (server-side)
        const uploadToken = await cm.createUploadToken({
          folder: 'user-uploads',
          maxBytes: 10 * 1024 * 1024,
          allowedFormats: ['jpg', 'png', 'webp'],
          expiresIn: 600,
        });
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        res = requests.post(
            f"{API}/upload/presigned",
            auth=AUTH,
            json={"folder": "user-uploads", "maxBytes": 10 * 1024 * 1024, "allowedFormats": ["jpg", "png", "webp"], "expiresIn": 600},
            timeout=30,
        )
        res.raise_for_status()
        upload_token = res.json()  # {"token", "expiresAt", "uploadUrl", "header"}
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $uploadToken = json_decode((string) $client->post('upload/presigned', [
            'json' => ['folder' => 'user-uploads', 'maxBytes' => 10 * 1024 * 1024, 'allowedFormats' => ['jpg', 'png', 'webp'], 'expiresIn' => 600],
        ])->getBody(), true);
      `,
    },
  ];
}

/** Browser side of a token upload. */
export function browserTokenUploadSnippets(): Snippet[] {
  return [
    {
      lang: 'javascript',
      label: 'Browser',
      code: code`
        // 1. Ask YOUR backend for a token (it calls POST /upload/presigned)
        const { token, uploadUrl, header } = await (await fetch('/api/upload-token')).json();

        // 2. Upload straight to the API — the API secret never reaches the browser
        const form = new FormData();
        form.append('file', fileInput.files[0]);
        const res = await fetch(uploadUrl, { method: 'POST', headers: { [header]: token }, body: form });
        const asset = await res.json();
        if (!res.ok) throw new Error(asset.message);
      `,
    },
    {
      lang: 'sdk',
      label: 'JS SDK (browser)',
      code: code`
        import { uploadWithToken } from '@cloudmedia/sdk';

        const uploadToken = await (await fetch('/api/upload-token')).json();
        const asset = await uploadWithToken(fileInput.files[0], {
          token: uploadToken,
          onProgress: ({ ratio }) => console.log(Math.round(ratio * 100) + '%'),
        });
      `,
    },
  ];
}

export function resumableSnippets(v: DocsValues): Snippet[] {
  return [
    {
      lang: 'curl',
      code: code`
        # 1. Start a session (734 MB file). Part size: 5-100 MiB, 16 MiB by default.
        curl -X POST "${v.apiBase}/upload/sessions" \\
          ${CURL_AUTH} \\
          -H "Content-Type: application/json" \\
          -d '{"filename":"launch.mp4","size":734003200,"folder":"videos"}'
        # → { "id": "<session_id>", "partSize": 16777216, "totalParts": 44, "uploadedParts": [], … }

        # 2. Upload parts (numbered from 1, any order, in parallel). Every part except the last
        #    must be exactly partSize bytes; re-uploading a part replaces it.
        split -b 16777216 -d -a 3 launch.mp4 part-      # part-000 is part 1, part-001 is part 2…
        curl -X PUT "${v.apiBase}/upload/sessions/<session_id>/parts/1" \\
          ${CURL_AUTH} \\
          -H "Content-Type: application/octet-stream" \\
          --data-binary @part-000

        # 3. Resuming? The session lists the parts already stored.
        curl "${v.apiBase}/upload/sessions/<session_id>" ${CURL_AUTH}

        # 4. Assemble, verify and create the asset (DELETE the session instead to abort)
        curl -X POST "${v.apiBase}/upload/sessions/<session_id>/complete" ${CURL_AUTH}
      `,
    },
    {
      lang: 'javascript',
      code: code`
        import { open, stat } from 'node:fs/promises';

        ${jsPreamble(v)}

        async function call(method, path, body, headers = {}) {
          const res = await fetch(API + path, { method, headers: { Authorization: AUTH, ...headers }, body });
          const data = res.status === 204 ? null : await res.json();
          if (!res.ok) throw new Error(data.message);
          return data;
        }

        const path = 'launch.mp4';
        const { size } = await stat(path);
        const session = await call('POST', '/upload/sessions', JSON.stringify({ filename: path, size, folder: 'videos' }), {
          'Content-Type': 'application/json',
        });
        // Persist session.id — after a crash, GET /upload/sessions/:id returns uploadedParts.

        const file = await open(path);
        try {
          const done = new Set(session.uploadedParts);
          for (let part = 1; part <= session.totalParts; part++) {
            if (done.has(part)) continue;
            const offset = (part - 1) * session.partSize;
            const length = Math.min(session.partSize, size - offset);
            const { buffer } = await file.read(Buffer.alloc(length), 0, length, offset);
            await call('PUT', '/upload/sessions/' + session.id + '/parts/' + part, buffer, { 'Content-Type': 'application/octet-stream' });
          }
        } finally {
          await file.close();
        }

        const asset = await call('POST', '/upload/sessions/' + session.id + '/complete');
        console.log(asset.status, asset.publicId);
      `,
    },
    {
      lang: 'sdk',
      code: code`
        ${SDK_CLIENT_NOTE}
        // Files above 32 MiB use resumable sessions automatically; resumable: true forces it.
        const asset = await cm.upload('./launch.mp4', {
          folder: 'videos',
          resumable: true,
          onSession: (session) => console.log('session', session.id), // persist it to resume later
          onProgress: ({ ratio }) => console.log(Math.round(ratio * 100) + '%'),
        });

        // After an interruption, continue with the stored session id:
        const resumed = await cm.resumeUpload('<session_id>', './launch.mp4');
      `,
    },
    {
      lang: 'python',
      code: code`
        ${pyPreamble(v)}

        path = "launch.mp4"
        size = os.path.getsize(path)
        res = requests.post(f"{API}/upload/sessions", auth=AUTH, json={"filename": path, "size": size, "folder": "videos"}, timeout=30)
        res.raise_for_status()
        session = res.json()  # persist session["id"] to resume after a crash

        done = set(session["uploadedParts"])
        with open(path, "rb") as f:
            for part in range(1, session["totalParts"] + 1):
                if part in done:
                    continue
                f.seek((part - 1) * session["partSize"])
                chunk = f.read(session["partSize"])
                r = requests.put(
                    f"{API}/upload/sessions/{session['id']}/parts/{part}",
                    auth=AUTH,
                    data=chunk,
                    headers={"Content-Type": "application/octet-stream"},
                    timeout=300,
                )
                r.raise_for_status()

        res = requests.post(f"{API}/upload/sessions/{session['id']}/complete", auth=AUTH, timeout=300)
        res.raise_for_status()
        asset = res.json()
      `,
    },
    {
      lang: 'php',
      code: code`
        ${phpPreamble(v)}

        $path = 'launch.mp4';
        $session = json_decode((string) $client->post('upload/sessions', [
            'json' => ['filename' => basename($path), 'size' => filesize($path), 'folder' => 'videos'],
        ])->getBody(), true);

        $handle = fopen($path, 'rb');
        for ($part = 1; $part <= $session['totalParts']; $part++) {
            if (in_array($part, $session['uploadedParts'], true)) {
                continue;
            }
            $chunk = stream_get_contents($handle, $session['partSize'], ($part - 1) * $session['partSize']);
            $client->put("upload/sessions/{$session['id']}/parts/$part", [
                'body' => $chunk,
                'headers' => ['Content-Type' => 'application/octet-stream'],
            ]);
        }
        fclose($handle);

        $asset = json_decode((string) $client->post("upload/sessions/{$session['id']}/complete")->getBody(), true);
      `,
    },
  ];
}
