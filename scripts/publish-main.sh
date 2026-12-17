#!/usr/bin/env bash
# Publish the private dev branch to the public main branch as one new commit.
#
# Usage: scripts/publish-main.sh "<commit message>"
#
# Copies dev's files onto main and commits with the GitHub noreply identity.
# (Each person's settings file, people/<person>.json, is git-ignored and never
# committed anywhere.) It never merges dev (whose history is
# private) and never pushes: review the commit, then `git push origin main`.
set -euo pipefail

message=${1:?usage: scripts/publish-main.sh "<commit message>"}
noreply=${PUBLISH_EMAIL:-288652+gavrie@users.noreply.github.com}

cd "$(git rev-parse --show-toplevel)"
[ "$(git symbolic-ref --short -q HEAD)" = dev ] || { echo "publish-main: run this from dev" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "publish-main: commit or stash your changes on dev first" >&2; exit 1; }

# Switching to main would silently overwrite (and the copy below would then
# delete) any git-ignored local file that main still tracks, such as an old
# people/<person>.json. Stop instead.
clobbered=$(git ls-tree -r --name-only main | while read -r f; do
  if [ -e "$f" ] && git check-ignore -q --no-index -- "$f"; then echo "$f"; fi
done)
if [ -n "$clobbered" ]; then
  echo "publish-main: main tracks these git-ignored local files; switching to it would overwrite them:" >&2
  echo "$clobbered" | sed 's/^/  /' >&2
  echo "publish-main: back them up, or remove them from main first." >&2
  exit 1
fi

git checkout -q main
restore() { git checkout -q dev; }
trap restore EXIT

git rm -rq --ignore-unmatch .
git checkout dev -- .

if git diff --cached --quiet; then
  echo "publish-main: main already matches dev; nothing to commit"
  exit 0
fi
git diff --cached --stat
GIT_AUTHOR_EMAIL=$noreply GIT_COMMITTER_EMAIL=$noreply git commit -q -m "$message"
git log --oneline -1
echo "publish-main: committed on main. Review it, then: git push origin main"
