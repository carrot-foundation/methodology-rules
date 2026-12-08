#!/bin/bash
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "Usage: $0 <remote> <branch> <application-bumps.json>" >&2
  exit 1
fi

remote=$1
branch_ref="refs/heads/$2"
target=$(git rev-parse HEAD)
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

refs=("HEAD:$branch_ref")
for tag in "${tags[@]}"; do
  tag_ref="refs/tags/$tag"
  git check-ref-format "$tag_ref"
  if git show-ref --verify --quiet "$tag_ref"; then
    local_target=$(git rev-parse --verify "$tag_ref^{commit}")
    if [ "$local_target" != "$target" ]; then
      echo "Local tag $tag points to $local_target, expected $target." >&2
      exit 1
    fi
  fi

  remote_target=$(remote_tag_commit "$tag_ref")
  if [ -n "$remote_target" ] && [ "$remote_target" != "$target" ]; then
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

git push --atomic "$remote" "${refs[@]}"

branch_target=$(git ls-remote --refs "$remote" "$branch_ref" | cut -f1)
if [ "$branch_target" != "$target" ]; then
  echo "Remote branch $branch_ref points to $branch_target, expected $target." >&2
  exit 1
fi
for tag in "${tags[@]}"; do
  remote_target=$(remote_tag_commit "refs/tags/$tag")
  if [ "$remote_target" != "$target" ]; then
    echo "Remote tag $tag points to $remote_target, expected $target." >&2
    exit 1
  fi
done
