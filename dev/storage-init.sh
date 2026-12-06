#!/bin/sh
# Creates the bucket, and a 1-day TTL on results/ as a backstop (the app
# deletes rendered files itself after RESULT_TTL_SECONDS). Safe to re-run.
set -eu
MASTER="${SEAWEEDFS_MASTER:-seaweedfs:9333}"
BUCKET="${S3_BUCKET:-templater}"
until echo "cluster.check" | weed shell -master="$MASTER" >/dev/null 2>&1; do
  echo "waiting for seaweedfs..."; sleep 2
done
echo "s3.bucket.list" | weed shell -master="$MASTER" | grep -qw "$BUCKET" \
  || echo "s3.bucket.create -name $BUCKET" | weed shell -master="$MASTER"
echo "fs.configure -locationPrefix=/buckets/$BUCKET/results/ -ttl=1d -apply" \
  | weed shell -master="$MASTER" >/dev/null
echo "bucket $BUCKET ready"
