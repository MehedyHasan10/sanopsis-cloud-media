"""CloudMedia Python quick start: upload -> list -> transformation URL -> signed URL -> delete.

    pip install cloudmedia            # or: pip install -e ../../sdks/python
    export CLOUDMEDIA_API_URL=... CLOUDMEDIA_MEDIA_URL=... CLOUDMEDIA_CLOUD_NAME=... CLOUDMEDIA_API_KEY=... CLOUDMEDIA_API_SECRET=...
    python quickstart.py photo.jpg
"""

import sys

from cloudmedia import CloudMedia, CloudMediaError


def main(path: str) -> int:
    cm = CloudMedia.from_env()

    try:
        # 1. Upload (files > 32 MiB automatically use resumable multipart sessions).
        asset = cm.upload(
            path,
            folder="examples/python",
            tags=["example", "sdk"],
            alt_text="Uploaded by the Python example",
            eager=[{"width": 400, "height": 400, "crop": "fill", "gravity": "auto"}],
            on_progress=lambda done, total: print(f"\rupload {done * 100 // max(total, 1)}%", end=""),
        )
        print(f"\nuploaded {asset['publicId']} ({asset['format']}, {asset['size']} bytes, {asset['status']})")

        # 2. List the folder (lazy pagination).
        for item in cm.assets.iterate(folder="examples/python", sort="createdAt", order="desc"):
            print(f" - {item['publicId']}  {item.get('width') or '?'}x{item.get('height') or '?'}  tags={','.join(item.get('tags', []))}")

        # 3. Transformation URLs (no network).
        print("thumbnail:", cm.url(asset["publicId"], width=600, height=400, crop="fill", gravity="auto", quality="auto", format="webp"))
        print("srcset   :", cm.srcset(asset["publicId"], widths=[320, 640, 960], crop="fill", aspect_ratio="3:2", format="webp"))

        # 4. Make it private and sign a URL valid for 10 minutes.
        cm.assets.update(asset["id"], access="PRIVATE")
        print("signed   :", cm.signed_url(asset["publicId"], width=800, format="jpg", expires_in=600))

        # Render a derivative ahead of time (cached by the delivery service).
        derivative = cm.assets.transform(asset["id"], {"width": 1200, "format": "avif"})
        print("derivative:", derivative["url"], derivative["size"], "bytes")

        # 5. Delete (recycle bin), then purge permanently.
        cm.assets.delete(asset["id"])
        cm.assets.purge(asset["id"])
        print("deleted", asset["id"])
        return 0
    except CloudMediaError as err:
        print(f"\nCloudMedia error {err.status_code}: {err.message} (request {err.request_id}) {err.details or ''}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("usage: python quickstart.py <path-to-image>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
