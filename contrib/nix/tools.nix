# The one-off jobs: migrate, seed, invites, the demo, and the food-data imports.
# This is the Docker image's `tools` target as Nix commands — docker-compose runs
# them as `docker compose --profile tools run --rm tools npm run …`.
#
# They are wrappers over the server package's staged tree (the app is not built
# twice): the same package.json scripts, run with the devDependency tsx against
# the same sources. DATABASE_URL comes from the environment, exactly like the
# compose tools service reads it from .env.
{
  lib,
  pkgs,
  version,
  opennutrition,
}:

let
  libDir = "${opennutrition}/lib/opennutrition";
  tsx = libDir + "/node_modules/.bin/tsx";

  # Wrapper name -> the package.json script it runs.
  tools = {
    "opennutrition-migrate" = "scripts/migrate.ts";
    "opennutrition-seed" = "scripts/seed.ts";
    "opennutrition-invite" = "scripts/invite.ts";
    "opennutrition-demo" = "scripts/demo.ts";
    "opennutrition-import-usda" = "scripts/import/usda.ts";
    "opennutrition-import-off" = "scripts/import/off.ts";
    "opennutrition-import-swiss" = "scripts/import/swiss.ts";
    "opennutrition-import-swiss-names" = "scripts/import/swiss-names.ts";
    "opennutrition-import-dsld" = "scripts/import/dsld.ts";
  };
in
pkgs.runCommand "opennutrition-tools-${version}"
  {
    inherit version;
    # Build-time proof: if the staged tree is missing the runner or a script,
    # that is a packaging bug — fail here, where it is cheap, rather than at
    # some operator's command line.
    passthru.opennutrition = opennutrition;
  }
  ''
    mkdir -p $out/bin
    ${lib.concatStringsSep "\n" (
      lib.mapAttrsToList (name: script: ''
        if [ ! -x "${tsx}" ]; then
          echo "opennutrition-tools: ${tsx} is not in the package" >&2
          exit 1
        fi
        if [ ! -f "${libDir}/${script}" ]; then
          echo "opennutrition-tools: ${script} is not in the package" >&2
          exit 1
        fi
        {
          echo '#!/bin/sh'
          echo '# openNutrition ${name} — the package.json entry for ${script}.'
          echo 'set -e'
          echo 'cd ${libDir}'
          echo 'exec ${tsx} ${script} "$@"'
        } > $out/bin/${name}
        chmod +x $out/bin/${name}
      '') tools
    )}
  ''
