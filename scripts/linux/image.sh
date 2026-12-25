#!/usr/bin/env bash
# Builds the Ubuntu test image (scripts/linux/Dockerfile) with the pnpm version of the repo: the field
# "packageManager" in package.json is the only source (WP-167). Every argument goes to `docker build`.
#
#   scripts/linux/image.sh -t parallax-linux:24.04 --build-arg UBUNTU=24.04
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
# "pnpm@12.3.4" or "pnpm@12.3.4+sha512.<hash>" -> 12.3.4
pnpm_version="$(sed -nE 's/^[[:space:]]*"packageManager":[[:space:]]*"pnpm@([0-9]+\.[0-9]+\.[0-9]+)(\+[^"]*)?",?[[:space:]]*$/\1/p' package.json)"
if [ -z "$pnpm_version" ]; then
  echo "no exact pnpm version in \"packageManager\" of package.json" >&2
  exit 1
fi
# The context is the folder of the Dockerfile only: no repo files go into the image.
exec docker build --build-arg "PNPM_VERSION=${pnpm_version}" "$@" scripts/linux
