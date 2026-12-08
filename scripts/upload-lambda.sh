#!/bin/bash
set -euo pipefail

# Check if the correct number of arguments are provided
if [ "$#" -lt 3 ] || [ "$#" -gt 5 ]; then
  echo "Usage: $0 <project_folder> <zip_path> <environment> [resource_name] [project_name]"
  exit 1
fi

PROJECT_FOLDER=$1
ZIP_PATH=$2
ENVIRONMENT=$3

FILE_CHECKSUM=$(md5sum "$ZIP_PATH" | cut -f1 -d" ")
FILE_NAME=$(basename "$ZIP_PATH" .zip)

S3_BUCKET=elrond-$ENVIRONMENT-methodology-rules-lambda-artifacts
S3_FOLDER=$(echo "$PROJECT_FOLDER" | sed 's/^apps\/methodologies\///' | sed 's/rule-processors\///')
S3_KEY=$S3_FOLDER/$FILE_NAME-$FILE_CHECKSUM.zip
S3_URL=s3://$S3_BUCKET/$S3_KEY

METHODOLOGY_SLUG=$(echo "$PROJECT_FOLDER" | sed -n 's/^apps\/methodologies\/\([^/]*\)\/rule-processors\/.*/\1/p')

# Use provided resource name or derive from S3_FOLDER
if [ "$#" -ge 4 ]; then
  RESOURCE_NAME=$4
  # Validate resource name length
  MAX_RESOURCE_NAME_LENGTH=110  # excludes mandatory 'methodologies-' prefix and 'rule-processors' suffix
  if [ ${#RESOURCE_NAME} -gt $MAX_RESOURCE_NAME_LENGTH ]; then
    echo "Error: Resource name '$RESOURCE_NAME' is ${#RESOURCE_NAME} characters long."
    echo "Resource names must be $MAX_RESOURCE_NAME_LENGTH characters or less (after removing the 'methodologies-' prefix and 'rule-processors) to stay within the 80-char SQS queue limit."
    exit 1
  fi
  RULE_NAME=$RESOURCE_NAME
else
  RULE_NAME=$(echo "$S3_FOLDER" | sed 's/\//-/g')
fi

RULE_NAME=$(echo "$RULE_NAME" | sed 's/methodologies-//g' | sed 's/rule-processors-//g')

GIT_REPO_URL=$(git config --get remote.origin.url | sed 's/\.git//g')

COMMIT_HASH=$(git rev-parse HEAD)
SOURCE_CODE_URL=$GIT_REPO_URL/tree/$COMMIT_HASH/$PROJECT_FOLDER

if [ -n "${LAMBDA_METADATA_DIRECTORY:-}" ]; then
  PROJECT_NAME=${5:-}
  if [[ ! "$PROJECT_NAME" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    echo "A valid Nx project name is required when writing deployment metadata." >&2
    exit 1
  fi
fi

aws s3 cp "$ZIP_PATH" "$S3_URL"
echo "Uploaded $ZIP_PATH to $S3_URL"

if [ -n "${LAMBDA_METADATA_DIRECTORY:-}" ]; then
  ENTRY=$(mktemp "$LAMBDA_METADATA_DIRECTORY/.entry.XXXXXXXX")
  trap 'rm -f "$ENTRY"' EXIT
  jq -n \
    --arg rule "$RULE_NAME" \
    --arg methodology "$METHODOLOGY_SLUG" \
    --arg commit "$COMMIT_HASH" \
    --arg checksum "$FILE_CHECKSUM" \
    --arg source "$SOURCE_CODE_URL" \
    --arg bucket "$S3_BUCKET" \
    --arg key "$S3_KEY" \
    '{
      "rule-name": $rule,
      "methodology-slug": $methodology,
      "commit-hash": $commit,
      "file-checksum": $checksum,
      "source-code-url": $source,
      "s3-bucket": $bucket,
      "s3-key": $key
    }' > "$ENTRY"

  # Publish a complete entry and fail if this project was written twice.
  ln "$ENTRY" "$LAMBDA_METADATA_DIRECTORY/$PROJECT_NAME.json"
fi
