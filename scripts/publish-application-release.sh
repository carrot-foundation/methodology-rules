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

release_is_on_branch() {
  local commit
  commit=$(git ls-remote --refs "$remote" "$branch_ref" | cut -f1) || return 2
  if [ -z "$commit" ]; then
    return 1
  fi
  if ! git cat-file -e "$commit^{commit}" 2>/dev/null; then
    git fetch --no-tags "$remote" "$branch_ref" || return 2
    commit=$(git rev-parse FETCH_HEAD) || return 2
  fi
  git merge-base --is-ancestor "$target" "$commit"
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
if release_is_on_branch; then
  : # The release may already be published when retrying after the branch advances.
else
  status=$?
  if [ "$status" -ne 1 ]; then
    exit "$status"
  fi
  refs+=("HEAD:$branch_ref")
fi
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

if [ "${#refs[@]}" -ne 0 ]; then
  git push --atomic "$remote" "${refs[@]}"
fi

if ! release_is_on_branch; then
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
