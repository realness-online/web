#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
node .auto/measure.js
