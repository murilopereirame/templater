#!/bin/sh
# Starts SeaweedFS (master, volume, filer and S3 gateway in one process) with
# the S3 admin credentials taken from a Docker secret.
set -eu
export AWS_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-templater}"
AWS_SECRET_ACCESS_KEY="$(cat "${S3_SECRET_ACCESS_KEY_FILE:-/run/secrets/templater_s3_secret_key}")"
export AWS_SECRET_ACCESS_KEY
exec /entrypoint.sh server -dir=/data -s3 -s3.port=8333 -volume.max=0 -ip.bind=0.0.0.0
