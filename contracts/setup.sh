#!/usr/bin/env bash
# Installs Solidity libraries as git submodules. Run once from the repo root: ./contracts/setup.sh
set -e
cd "$(dirname "$0")"
forge install foundry-rs/forge-std Reactive-Network/reactive-lib-omni OpenZeppelin/openzeppelin-contracts
