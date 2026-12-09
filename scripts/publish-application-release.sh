#!/bin/bash
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "Usage: $0 <remote> <branch> <application-bumps.json>" >&2
  exit 1
fi

remote=$1
branch_ref="refs/heads/$2"
target=$(git rev-parse HEAD)
event=$(git rev-parse "$target^1")
bumps=$3
git check-ref-format "$branch_ref"

remote_tag_commit() {
  local tag_ref=$1
  local refs
  refs=$(git ls-remote "$remote" "$tag_ref" "$tag_ref^{}") || return
  awk -v ref="$tag_ref" '
    $2 == ref { direct = $1 }
    $2 == ref "^{}" { peeled = $1 }
    END { print (peeled ? peeled : direct) }
  ' <<< "$refs"
}

release_state() {
  local tip common
  git fetch --quiet --no-tags "$remote" "$branch_ref" || return
  tip=$(git rev-parse FETCH_HEAD) || return

  if [ "$tip" = "$event" ]; then
    echo eligible
    return
  fi

  common=$(git merge-base "$target" "$tip") || return
  case "$common" in
    "$target") echo published ;;
    "$event") echo superseded ;;
    *)
      echo "Remote branch $branch_ref at $tip diverged from release event $event." >&2
      return 1
      ;;
  esac
}

skip_superseded_release() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "superseded=true" >> "$GITHUB_OUTPUT"
  fi
  echo "::notice::Release event $event was superseded on $branch_ref. Skipping publication."
}

push_rejected_stale_branch() {
  # Git reports early branch rejections in porcelain output. For later races,
  # recognize receive-pack's ref-lock message if present. Other wording keeps the push failed.
  awk -F '\t' -v ref="$branch_ref" -v event="$event" '
    $1 == "!" && $2 == "HEAD:" ref {
      stale = $3 ~ /^\[rejected\] \((fetch first|non-fast-forward)\)$/
      transaction = $3 == "[remote rejected] (atomic transaction failed)"
    }
    index($0, "cannot lock ref \047" ref "\047: is at ") &&
      $0 ~ (" but expected " event "[[:space:]]*$") { moved = 1 }
    END { exit !(stale || (transaction && moved)) }
  ' <<< "$1"
}

tags=()
if [ -f "$bumps" ]; then
  tag_names=$(jq -er '
    if type != "array" then error("Expected an array of application bumps")
    else map(
      if (.methodology | type) != "string" or (.newVersion | type) != "string"
      then error("Expected methodology and newVersion strings")
      else "methodology-application/\(.methodology)@\(.newVersion)"
      end
    ) | join("\n") end
  ' "$bumps")
  if [ -n "$tag_names" ]; then
    while IFS= read -r tag; do
      tags+=("$tag")
    done <<< "$tag_names"
  fi
fi

refs=()
state=$(release_state)
case "$state" in
  superseded) skip_superseded_release; exit 0 ;;
  eligible) refs+=("HEAD:$branch_ref") ;;
esac

for tag in "${tags[@]}"; do
  tag_ref="refs/tags/$tag"
  git check-ref-format "$tag_ref"
  # The workflow serializes releases and local tags are fixed at checkout, so
  # preflight already checked for supersession before validating those tags.
  if git show-ref --verify --quiet "$tag_ref"; then
    local_target=$(git rev-parse --verify "$tag_ref^{commit}")
    if [ "$local_target" != "$target" ]; then
      echo "Local tag $tag points to $local_target, expected $target." >&2
      exit 1
    fi
  fi

  remote_target=$(remote_tag_commit "$tag_ref")
  if [ -n "$remote_target" ] && [ "$remote_target" != "$target" ]; then
    if [ "$state" = eligible ] && [ "$(release_state)" = superseded ]; then
      skip_superseded_release
      exit 0
    fi
    echo "Remote tag $tag points to $remote_target, expected $target." >&2
    exit 1
  fi

  if ! git show-ref --verify --quiet "$tag_ref"; then
    git tag "$tag" "$target"
  fi
  if [ -z "$remote_target" ]; then
    refs+=("$tag_ref:$tag_ref")
  fi
done

if [ "${#refs[@]}" -ne 0 ]; then
  if push_output=$(LC_ALL=C git push --porcelain --atomic "$remote" "${refs[@]}" 2>&1); then
    printf '%s\n' "$push_output"
  else
    status=$?
    if [ "$state" = eligible ] && push_rejected_stale_branch "$push_output" &&
      [ "$(release_state)" = superseded ]; then
      skip_superseded_release
      exit 0
    fi
    printf '%s\n' "$push_output" >&2
    exit "$status"
  fi
fi

if [ "$(release_state)" != published ]; then
  echo "Unable to verify that remote branch $branch_ref contains release commit $target." >&2
  exit 1
fi
for tag in "${tags[@]}"; do
  remote_target=$(remote_tag_commit "refs/tags/$tag")
  if [ "$remote_target" != "$target" ]; then
    echo "Remote tag $tag points to $remote_target, expected $target." >&2
    exit 1
  fi
done
