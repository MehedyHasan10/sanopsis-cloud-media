#!/bin/sh
# Starts a single-node SeaweedFS (master + volume + filer + S3 gateway) with one S3 identity
# whose credentials come from the environment. The S3 port is never published publicly.
set -eu
: "${S3_ACCESS_KEY:?S3_ACCESS_KEY is required}"
: "${S3_SECRET_KEY:?S3_SECRET_KEY is required}"
umask 077
mkdir -p /data /tmp/cloudmedia
cat > /tmp/cloudmedia/s3.json <<EOF
{
  "identities": [
    {
      "name": "cloudmedia",
      "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Admin", "Read", "List", "Tagging", "Write"]
    }
  ]
}
EOF
exec weed server \
  -dir=/data \
  -ip.bind=0.0.0.0 \
  -master.volumeSizeLimitMB="${VOLUME_SIZE_LIMIT_MB:-1024}" \
  -volume.max=0 \
  -s3 \
  -s3.port=8333 \
  -s3.config=/tmp/cloudmedia/s3.json
