#!/usr/bin/env bash
# Publishes the version in package.json as a GitHub release, once. Run by .github/workflows/check.yml on main.
# Needs GH_TOKEN, GH_REPO and SHA (the commit to tag).
set -euo pipefail
cd "$(dirname "$0")/.."
notes=$(bun scripts/release-notes.ts)
tag="v$(bun -p 'require("./package.json").version')"

released() { gh release view "$tag" --json tagName >/dev/null 2>&1; }
if released; then echo "$tag is already released"; exit 0; fi
if gh release create "$tag" --target "$SHA" --title "$tag" --notes "$notes"; then exit 0; fi
# Two merges close together can both get here: the other one may just have published it.
released && { echo "$tag was released by another run"; exit 0; }
exit 1
