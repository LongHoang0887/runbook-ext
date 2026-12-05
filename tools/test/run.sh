#!/usr/bin/env bash
# Runs test pages in headless Chrome and reports the title each one ends with.
#   tools/test/run.sh             every tools/test/*.test.html
#   tools/test/run.sh selectors   only tools/test/selectors.test.html
# Needs the static server from the repo root on 127.0.0.1:8099, and must run outside the
# command sandbox (Chrome cannot create its profile socket inside it).
# A page passes only if its title starts with PASS; one that never set PASS/FAIL (script
# error, 404) fails.

set -u
cd "$(dirname "$0")" || exit 2

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
BASE=http://127.0.0.1:8099/tools/test

if [ $# -eq 0 ]; then
  names=()
  for f in *.test.html; do names+=("${f%.test.html}"); done
else
  names=("$@")
fi

status=0
for name in "${names[@]}"; do
  profile=$(mktemp -d)
  dom=$("$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$profile" \
    --virtual-time-budget=10000 --dump-dom "$BASE/$name.test.html" 2>/dev/null)
  rm -rf "$profile"

  title=$(printf '%s' "$dom" | perl -0ne 'print $1 if m{<title>(.*?)</title>}s')
  echo "$name: ${title:-(no title)}"
  case "$title" in
    PASS*) ;;
    *)
      status=1
      printf '%s' "$dom" | perl -0ne '
        if (m{<pre id="out">(.*?)</pre>}s) {
          my $t = $1;
          $t =~ s/&lt;/</g; $t =~ s/&gt;/>/g; $t =~ s/&quot;/"/g; $t =~ s/&#39;/\x27/g; $t =~ s/&amp;/&/g;
          $t =~ s/^/  /mg;
          print "$t\n" if $t =~ /\S/;
        }'
      ;;
  esac
done
exit $status
