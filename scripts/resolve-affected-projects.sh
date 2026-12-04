#!/bin/sh
set -eu

projects_file=$(mktemp)
trap 'rm -f "$projects_file"' 0

has_affected_projects() {
  output=$1
  shift

  if ! pnpm nx show projects -t "$@" --affected --json > "$projects_file" 2>/dev/null; then
    printf 'Nx affected query failed for %s.\n' "$output" >&2
    return 1
  fi

  node scripts/resolve-affected-projects.cjs "$output" < "$projects_file"
}

backend=$(has_affected_projects backend lint ts)
upload_lambda=$(has_affected_projects upload-lambda upload-lambda)

# Neither flag should be available when one of the queries fails.
printf 'backend=%s\nupload-lambda=%s\n' "$backend" "$upload_lambda"
