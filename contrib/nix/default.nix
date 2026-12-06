# The openNutrition package set — shared by the flake (packages, the `nix run`
# stack, the NixOS module's default), so the app is built once and every consumer
# gets the same store path.
#
# The release version is whatever the repo's package.json says, the same file the
# Docker image reads, so the Nix packages can never drift from the release they
# ship.
{
  pkgs,
  callPackage ? pkgs.callPackage,
}:

let
  version = (builtins.fromJSON (builtins.readFile ../../package.json)).version;

  # The server package; the tools wrappers reuse its staged tree instead of
  # building the Next.js app a second time.
  opennutrition = callPackage ./package.nix { inherit version; };
in
{
  inherit opennutrition;

  opennutrition-tools = callPackage ./tools.nix {
    inherit version opennutrition;
  };
}
