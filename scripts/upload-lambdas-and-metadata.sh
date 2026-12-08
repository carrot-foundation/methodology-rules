#!/bin/bash
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <environment>" >&2
  exit 1
fi

ENVIRONMENT=$1
METADATA_DIRECTORY=$(mktemp -d)
trap 'rm -rf "$METADATA_DIRECTORY"' EXIT
trap 'exit 1' HUP INT TERM

mkdir "$METADATA_DIRECTORY/entries"
export LAMBDA_METADATA_DIRECTORY="$METADATA_DIRECTORY/entries"

PROJECTS=$(pnpm nx show projects -t upload-lambda --affected --json)
PROJECT_LIST=$(jq -er '
  if type == "array"
    and all(.[]; type == "string" and test("^[A-Za-z0-9][A-Za-z0-9._-]*$"))
    and length == (unique | length)
  then sort | join(",")
  else error("Invalid Nx upload-lambda project list")
  end
' <<< "$PROJECTS")

if [ -z "$PROJECT_LIST" ]; then
  echo "No affected Lambdas to upload."
  exit 0
fi

# Use the same selection for upload and consolidation. Build from source
# because branch CI can write artifacts to the shared Nx cache.
pnpm nx run-many --target=upload-lambda --projects="$PROJECT_LIST" --configuration=production --environment="$ENVIRONMENT" --parallel=10 --skip-nx-cache

EXPECTED=$(jq -c 'map(. + ".json") | sort' <<< "$PROJECTS")
ACTUAL=$(find "$LAMBDA_METADATA_DIRECTORY" -maxdepth 1 -name '*.json' -exec basename {} \; | jq -Rsc 'split("\n") | map(select(length > 0)) | sort')
if [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "Incomplete Lambda metadata. Expected $EXPECTED, found $ACTUAL." >&2
  exit 1
fi

FILE_PATH="$METADATA_DIRECTORY/rules-metadata.json"
jq -es '
  if length == (map(."rule-name") | unique | length) then
    {rulesMetadata: sort_by(."rule-name")}
  else
    error("Duplicate rule names in Lambda metadata")
  end
' "$LAMBDA_METADATA_DIRECTORY"/*.json > "$FILE_PATH"

FILE_CHECKSUM=$(md5sum "$FILE_PATH" | cut -f1 -d" ")
S3_BUCKET=elrond-$ENVIRONMENT-methodology-rules-metadata-lambda-artifacts
S3_URL="s3://$S3_BUCKET/rules-metadata-$FILE_CHECKSUM.json"

aws s3 cp "$FILE_PATH" "$S3_URL"
echo "Uploaded rules-metadata.json to $S3_URL"
