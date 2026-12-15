#!/bin/sh
# Does running the answer-key script again give identical files?
set -e
cd "$(dirname "$0")/.."
before=$(mktemp)
after=$(mktemp)
find tests/key build/key -type f | sort | xargs shasum -a 256 > "$before"
(cd tools && uv run python answer_key.py > /dev/null)
find tests/key build/key -type f | sort | xargs shasum -a 256 > "$after"
diff "$before" "$after" && echo "identical: $(wc -l < "$after") files"
rm -f "$before" "$after"
