# openNutrition's server, packaged the way the project itself deploys it.
#
# `npm run build` is `next build` with `output: 'standalone'`, so the build leaves
# a tree the Docker image assembles by hand: `.next/standalone` (server.js plus
# its own traced node_modules) with `.next/static`, `public/` and the `drizzle`
# migrations copied beside it — scripts/start.sh performs the same three copies,
# and src/db/index.ts loads the migrations from `process.cwd()/drizzle`, which is
# why the standalone server is started from its own directory.
#
# The one difference from the Docker path: this package keeps the whole
# node_modules next to server.js. Four packages are declared
# `serverExternalPackages` in next.config.ts (web-push, sharp,
# @electric-sql/pglite, postgres), so Next never bundles them — they are
# require()'d from node_modules at runtime. Next's tracer copies them into the
# standalone tree, but a trace is a heuristic; the full tree is a guarantee, and
# the tools package (tsx, drizzle-orm, the import readers) needs it anyway.
{
  lib,
  buildNpmPackage,
  nodejs_22,
  importNpmLock,
  version,
}:

let
  libDir = "$out/lib/opennutrition";

  # The repository root, two levels up from this file — where package.json and
  # package-lock.json live, and the source Next builds. Kept internal to this
  # file on purpose: as a function argument, callPackage would fill it from
  # pkgs.src, which is a renamed-package throw on current nixpkgs.
  src = ./../..;
in
buildNpmPackage {
  pname = "opennutrition";
  inherit version src;

  # Dependencies come from the lockfile at the repo root — the same tree
  # `npm ci` installs for the Docker build, same registry, same hashes.
  #
  # The manifests are read through string interpolation rather than left to
  # importNpmLock's own defaults: those append to the npmRoot *path*, and
  # appending to the flake's source path realises its store context at eval
  # time — which on current nixpkgs collapses the whole package set into its
  # aliases. String interpolation carries the context without realising it.
  # Every lock entry resolves over https, so no npmRoot is needed for
  # importNpmLock — and the build hook must not be given one either: it would
  # install into the read-only store copy of the source instead of the writable
  # unpacked tree.
  npmDeps = importNpmLock {
    package = builtins.fromJSON (builtins.readFile "${src}/package.json");
    packageLock = builtins.fromJSON (builtins.readFile "${src}/package-lock.json");
  };
  npmConfigHook = importNpmLock.npmConfigHook;

  nodejs = nodejs_22;

  # package.json's "build" script is `next build`.
  npmBuildScript = "build";

  env = {
    # No telemetry, and no network for upgrade advisories either — this is a
    # hermetic build; next.config.ts asks for security advisories on upgrade,
    # which would need network we deliberately do not have here.
    NEXT_TELEMETRY_DISABLED = "1";
    # A devDependency's install script must never fetch browsers in the sandbox.
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
    # Placeholders for the wrapper script (substituteAll reads these). libDir
    # goes through placeholder "out" so the substituted value is the real output
    # path — a plain "$out/…" string would land in the wrapper verbatim.
    libDir = "${placeholder "out"}/lib/opennutrition";
    nodeBin = "${nodejs_22}/bin/node";
  };

  installPhase = ''
    runHook preInstall

    mkdir -p ${libDir}

    # The standalone server: server.js, its chunks, its traced node_modules.
    cp -r .next/standalone/. ${libDir}/

    # The three trees Next puts beside it in the Docker image (see the Dockerfile
    # and scripts/start.sh): hashed static assets, public files (icons, the web
    # app manifest) and the SQL migrations, which the server loads from its
    # working directory.
    mkdir -p ${libDir}/.next ${libDir}/public
    cp -r .next/static ${libDir}/.next/static
    cp -r public/. ${libDir}/public/
    cp -r drizzle ${libDir}/drizzle

    # The full dependency tree (see the header comment).
    if [ -e node_modules ]; then cp -r node_modules ${libDir}/; fi

    # The tools' sources: package.json's one-off scripts (migrate, seed,
    # invite, the imports) run with tsx against this same tree — the
    # equivalent of the Docker tools image — and their relative imports
    # (../src/…) resolve because both directories land side by side.
    # tsconfig.json comes along for the same reason the scripts need it in
    # the repo: tsx resolves the `@/*` path aliases through it.
    cp -r src ${libDir}/src
    cp -r scripts ${libDir}/scripts
    cp tsconfig.json ${libDir}/tsconfig.json
    # The other @-alias target in tsconfig (client-side only today, staged so
    # the tools' module graph resolves however it grows).
    if [ -e local ]; then cp -r local ${libDir}/local; fi
    # The bundled seed data the seed tool reads from process.cwd()/seed —
    # public-domain USDA Foundation Foods and DSLD labels, as in the repo.
    if [ -e seed ]; then cp -r seed ${libDir}/seed; fi

    # The wrapper: run the server the way the Docker image does (`node
    # server.js` from the standalone directory), with the relative-path
    # handling scripts/start.sh performs — the standalone server chdirs into
    # its own folder, so pglite: paths and a relative UPLOAD_DIR must be made
    # absolute first or they would resolve against the read-only store copy.
    mkdir -p $out/bin
    substituteAll ${./wrapper.sh} $out/bin/opennutrition
    chmod +x $out/bin/opennutrition

    runHook postInstall
  '';

  meta = with lib; {
    description = "openNutrition server — self-hosted food, supplement and body-weight tracker (Next.js standalone)";
    homepage = "https://github.com/DuarteSantos8/openNutrition";
    license = licenses.agpl3Plus;
    platforms = nodejs_22.meta.platforms;
  };
}
