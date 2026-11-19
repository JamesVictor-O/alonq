#!/usr/bin/env bash
# Fetches the Solidity libraries. Run once after cloning: ./contracts/setup.sh
#
# The libraries are git submodules pinned to the versions in foundry.lock, so a fresh clone
# only needs them checked out. `git clone --recurse-submodules` does the same thing.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .gitmodules ]; then
  git submodule update --init --recursive
else
  # First-time setup only: install at the pinned versions (keep in sync with contracts/foundry.lock).
  cd contracts
  forge install \
    foundry-rs/forge-std@v1.17.0 \
    Reactive-Network/reactive-lib-omni@v0.1.0 \
    OpenZeppelin/openzeppelin-contracts@v5.7.0
fi
