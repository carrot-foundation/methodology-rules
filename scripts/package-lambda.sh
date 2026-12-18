#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <build_path> <zip_path>" >&2
  exit 1
fi

BUILD_PATH=$1
ZIP_PATH=$2
SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname "$0")" && pwd)
ZIP_DIR=$(dirname "$ZIP_PATH")
ZIP_FILE_NAME=$(basename "$ZIP_PATH")

# Verify the inputs before installing dependencies or packaging them.
node "$SCRIPT_DIR/check-lambda-package.cjs" "$BUILD_PATH"

# The rule Lambdas run on Linux arm64, regardless of the build host.
if ! pnpm install --prod --no-frozen-lockfile --ignore-scripts --os=linux --cpu=arm64 --libc=glibc --dir "$BUILD_PATH"; then
  echo "Error: Failed to install dependencies." >&2
  exit 1
fi

node "$SCRIPT_DIR/check-lambda-package.cjs" "$BUILD_PATH"

mkdir -p "$ZIP_DIR"
ABSOLUTE_ZIP_DIR=$(realpath "$ZIP_DIR")
TEMP_DIR=$(mktemp -d "$ABSOLUTE_ZIP_DIR/.package-lambda.XXXXXXXX")
trap 'rm -rf "$TEMP_DIR"' 0
trap 'exit 1' HUP INT TERM

(cd "$BUILD_PATH" && zip -y -r -q "$TEMP_DIR/$ZIP_FILE_NAME" .)
mv "$TEMP_DIR/$ZIP_FILE_NAME" "$ABSOLUTE_ZIP_DIR/$ZIP_FILE_NAME"
echo "Lambda .zip created at $ZIP_PATH"
