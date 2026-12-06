#!/bin/sh
# openNutrition — the Next.js standalone server.
# Generated from contrib/nix/wrapper.sh by package.nix (@libDir@ / @nodeBin@
# are substituted at build time). Kept a plain shell file so runtime expansion
# stays ordinary: the double-expansion problem (build shell vs. the wrapper's
# own shell) disappears.
set -e

# The standalone server changes into its own folder (src/server code resolves
# drizzle/ against process.cwd()), so relative paths in DATABASE_URL (pglite:)
# and UPLOAD_DIR are made absolute here first — the same dance scripts/start.sh
# does for the bare-repo deployment.
cd @libDir@

case "${DATABASE_URL:-}" in
pglite:/* | pglite:memory*) ;;
pglite:*)
	DATABASE_URL="pglite:$PWD/${DATABASE_URL#pglite:}"
	export DATABASE_URL
	;;
esac

case "${UPLOAD_DIR:-}" in
"" | /*) ;;
*)
	UPLOAD_DIR="$PWD/$UPLOAD_DIR"
	export UPLOAD_DIR
	;;
esac

exec @nodeBin@ server.js
