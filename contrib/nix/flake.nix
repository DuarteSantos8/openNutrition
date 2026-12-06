{
  description = "openNutrition — self-hosted food, supplement and body-weight tracker: flake & NixOS module";

  inputs = {
    # A release branch, not nixos-unstable: this flake is contributed packaging
    # that has to keep evaluating for self-hosters on a channel. unstable has
    # moved on to 26.11, which already dropped x86_64-darwin — one of the systems
    # eachDefaultSystem evaluates.
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
      ...
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};

        lib = nixpkgs.lib;

        opennutritionPackages = import ./default.nix { inherit pkgs; };

        opennutritionNixOSModule = self.nixosModules.opennutrition;

        # An expectation over one value: passes on equality, and reports both
        # sides on failure.
        differs =
          expected: actual:
          if actual == expected then true else "expected ${toString expected}, got ${toString actual}";

        # A NixOS config that enables the module with the given options — one
        # shape every scenario uses, so a scenario is only its differences from
        # the default.
        opennutritionConfig = attrs: {
          imports = [ opennutritionNixOSModule ];
          services.opennutrition = attrs // {
            enable = true;
          };
          # Provide a minimal but valid NixOS configuration so negative scenarios
          # fail for the module's own assertions, not for unrelated NixOS
          # validation (e.g., missing required options like networking.hostId).
          networking.hostId = "00000000";
          system.stateVersion = "25.05";
        };

        # The module's eval-level checks, as scenarios. Each scenario is one
        # NixOS config plus its expectations as predicates over the evaluated
        # config, or the demand that it fails to evaluate; the machinery is
        # module-check.nix.
        moduleCheck = import ./module-check.nix {
          inherit system;
          lib = nixpkgs.lib;
          pkgs = pkgs;
          name = "opennutrition-module-check";
          scenarios = [
            # Control: a minimal valid config that must evaluate successfully.
            # Verifies the baseline (including networking.hostId) is sound, so
            # negative scenarios failing for unrelated reasons would be caught.
            {
              label = "control";
              control = true;
              modules = [
                (opennutritionConfig { })
              ];
            }

            # The default config: every option left alone. Pins the whole
            # zero-config path — the local database on trust, the units and
            # their ordering, the environment, the sandbox.
            {
              label = "defaults";
              modules = [
                (opennutritionConfig { })
              ];
              expect = [
                {
                  label = "enable round-trips";
                  ok = c: c.services.opennutrition.enable;
                }
                {
                  label = "the port defaults to 3000";
                  ok = c: differs 3000 c.services.opennutrition.port;
                }
                {
                  label = "the server listens on loopback";
                  ok = c: differs "127.0.0.1" c.systemd.services.opennutrition.environment.HOSTNAME;
                }
                {
                  label = "the server unit is created";
                  ok = c: c.systemd.services ? opennutrition;
                }
                {
                  label = "the migrations unit is created";
                  ok = c: c.systemd.services ? opennutrition-migrate;
                }
                {
                  label = "the migrations run before the server";
                  ok = c: builtins.elem "opennutrition-migrate.service" c.systemd.services.opennutrition.requires;
                }
                {
                  label = "TRUST_PROXY defaults on";
                  ok = c: differs "1" (c.systemd.services.opennutrition.environment.TRUST_PROXY or "<missing>");
                }
                {
                  label = "sign-in stays on";
                  ok = c: differs "1" (c.systemd.services.opennutrition.environment.LOGIN_REQUIRED or "<missing>");
                }
                {
                  label = "the local database URL";
                  ok =
                    c:
                    differs "postgres://opennutrition@127.0.0.1:5432/opennutrition" (
                      c.systemd.services.opennutrition.environment.DATABASE_URL or "<missing>"
                    );
                }
                {
                  label = "the opennutrition user exists";
                  ok = c: c.users.users ? opennutrition;
                }
                {
                  label = "the default dataDir uses StateDirectory";
                  ok =
                    c:
                    differs "opennutrition" (
                      c.systemd.services.opennutrition.serviceConfig.StateDirectory or "<missing>"
                    );
                }
                {
                  label = "the uploads tmpfiles rule exists";
                  ok =
                    c:
                    builtins.elem "d /var/lib/opennutrition/uploads 0750 opennutrition opennutrition - -" c.systemd.tmpfiles.rules;
                }
                {
                  label = "the local database is ensured";
                  ok = c: builtins.elem "opennutrition" c.services.postgresql.ensureDatabases;
                }
                {
                  label = "the role owns the database";
                  ok =
                    c:
                    let
                      u = builtins.head c.services.postgresql.ensureUsers;
                    in
                    u.name == "opennutrition" && u.ensureDBOwnership;
                }
                {
                  label = "no password means localhost trust";
                  ok = c: lib.hasInfix "host all all 127.0.0.1/32 trust" c.services.postgresql.authentication;
                }
                {
                  label = "no db-password unit without a password";
                  ok = c: !(c.systemd.services ? opennutrition-db-password);
                }
                {
                  label = "nginx is untouched unless asked";
                  ok = c: !c.services.nginx.enable;
                }
                {
                  label = "the server unit is sandboxed";
                  ok = c: c.systemd.services.opennutrition.serviceConfig.NoNewPrivileges == true;
                }
                {
                  label = "the sandbox caps the syscall set";
                  ok =
                    c:
                    builtins.elem "@system-service" c.systemd.services.opennutrition.serviceConfig.SystemCallFilter
                    && builtins.elem "~@privileged" c.systemd.services.opennutrition.serviceConfig.SystemCallFilter;
                }
                {
                  label = "the unit can only write dataDir";
                  ok =
                    c:
                    builtins.elem "/var/lib/opennutrition" c.systemd.services.opennutrition.serviceConfig.ReadWritePaths;
                }
                {
                  label = "the migrations unit reads the same environment";
                  ok =
                    c:
                    differs "postgres://opennutrition@127.0.0.1:5432/opennutrition" (
                      c.systemd.services.opennutrition-migrate.environment.DATABASE_URL or "<missing>"
                    );
                }
              ];
            }

            # The docs' option → environment mapping must name every variable
            # the module sets. The env contract is restated in more places than
            # any other (module, `nix run` script, the app's .env.example), and
            # a stale table sends readers to the wrong source of truth.
            {
              label = "docs";
              doc = ../../docs/NIX.md;
              # This config sets the optional variables, so the table has to
              # name those too.
              modules = [
                (opennutritionConfig {
                  rpId = "nutrition.example.com";
                  privacy.operator = "Jane Doe";
                  privacy.contact = "jane@example.com";
                  privacy.backupRetention = "30 days";
                  openGym.url = "https://gym.example.com";
                  openGym.integrationOrigins = [ "https://gym.example.com" ];
                  usda.enabled = true;
                  usda.apiKey = "usda-key";
                  commercialBarcode.provider = "provider-x";
                  commercialBarcode.apiKey = "provider-key";
                  ai.provider = "anthropic";
                  ai.anthropicApiKey = "anthropic-key";
                  ai.anthropicModel = "claude-opus-5-5";
                  ai.claudeCodeBridgeUrl = "http://127.0.0.1:8788";
                  ai.claudeCodeBridgeSecret = "bridge-secret";
                  ai.openaiCompatBaseUrl = "http://127.0.0.1:8000/v1";
                  ai.openaiCompatApiKey = "compat-key";
                  ai.openaiCompatModel = "compat-model";
                  reminders = false;
                })
              ];
            }

            # A configured password: the URL carries it, SCRAM becomes the
            # localhost hba method, and the boot-time oneshot appears and is
            # required by the server.
            {
              label = "database password";
              modules = [
                (opennutritionConfig {
                  database.password = "s3cret-p@ss";
                })
              ];
              expect = [
                {
                  label = "the URL carries the escaped password";
                  ok =
                    c:
                    differs "postgres://opennutrition:s3cret-p%40ss@127.0.0.1:5432/opennutrition" (
                      c.systemd.services.opennutrition.environment.DATABASE_URL or "<missing>"
                    );
                }
                {
                  label = "scram-sha-256 becomes the localhost method";
                  ok = c: lib.hasInfix "host all all 127.0.0.1/32 scram-sha-256" c.services.postgresql.authentication;
                }
                {
                  label = "the password oneshot is created";
                  ok = c: c.systemd.services ? opennutrition-db-password;
                }
                {
                  label = "it runs as the postgres user";
                  ok = c: differs "postgres" c.systemd.services.opennutrition-db-password.serviceConfig.User;
                }
                {
                  label = "the server requires it";
                  ok = c: builtins.elem "opennutrition-db-password.service" c.systemd.services.opennutrition.requires;
                }
                {
                  label = "it runs before the migrations";
                  ok =
                    c: builtins.elem "opennutrition-db-password.service" c.systemd.services.opennutrition-migrate.after;
                }
              ];
            }

            # A passwordFile: the password stays out of the store. The URL has
            # none, the unit reads PGPASSWORD from the file, and the oneshot
            # reads the same file as the postgres user.
            {
              label = "database passwordFile";
              modules = [
                (opennutritionConfig {
                  database.passwordFile = "/run/agenix/opennutrition-db";
                })
              ];
              expect = [
                {
                  label = "the URL has no password";
                  ok =
                    c:
                    differs "postgres://opennutrition@127.0.0.1:5432/opennutrition" (
                      c.systemd.services.opennutrition.environment.DATABASE_URL or "<missing>"
                    );
                }
                {
                  label = "the unit reads the password file";
                  ok =
                    c:
                    builtins.elem "/run/agenix/opennutrition-db" c.systemd.services.opennutrition.serviceConfig.EnvironmentFile;
                }
                {
                  label = "the oneshot reads the same file";
                  ok =
                    c:
                    differs "/run/agenix/opennutrition-db" (
                      c.systemd.services.opennutrition-db-password.environment.OPENNUTRITION_DB_PASSWORD_FILE
                        or "<missing>"
                    );
                }
              ];
            }

            # An external database: the module must not touch the local
            # postgresql config, and still run the migrations before the server.
            {
              label = "external database";
              modules = [
                (opennutritionConfig {
                  database.createLocally = false;
                  database.url = "postgres://opennutrition:secret@db.example.com:5432/opennutrition";
                })
              ];
              expect = [
                {
                  label = "the URL is the external one";
                  ok =
                    c:
                    differs "postgres://opennutrition:secret@db.example.com:5432/opennutrition" (
                      c.systemd.services.opennutrition.environment.DATABASE_URL or "<missing>"
                    );
                }
                {
                  label = "the local postgresql stays off";
                  ok = c: !c.services.postgresql.enable;
                }
                {
                  label = "no local db-password oneshot";
                  ok = c: !(c.systemd.services ? opennutrition-db-password);
                }
                {
                  label = "the migrations still run";
                  ok = c: c.systemd.services ? opennutrition-migrate;
                }
                {
                  label = "the migrations no longer wait for postgresql";
                  ok = c: !(builtins.elem "postgresql-setup.service" c.systemd.services.opennutrition-migrate.after);
                }
              ];
            }

            # Migrations can be left to the operator.
            {
              label = "migrations off";
              modules = [
                (opennutritionConfig {
                  database.runMigrations = false;
                })
              ];
              expect = [
                {
                  label = "no migrate unit";
                  ok = c: !(c.systemd.services ? opennutrition-migrate);
                }
                {
                  label = "the server does not require it";
                  ok = c: !(builtins.elem "opennutrition-migrate.service" c.systemd.services.opennutrition.requires);
                }
              ];
            }

            # The AI provider and its keys render onto the unit.
            {
              label = "ai provider";
              modules = [
                (opennutritionConfig {
                  ai.provider = "openai-compatible";
                  ai.openaiCompatBaseUrl = "http://127.0.0.1:8000/v1";
                  ai.openaiCompatApiKey = "compat-key";
                  ai.openaiCompatModel = "compat-model";
                  ai.isThirdParty = true;
                })
              ];
              expect = [
                {
                  label = "the provider is selected";
                  ok = c: differs "openai-compatible" c.systemd.services.opennutrition.environment.AI_PROVIDER;
                }
                {
                  label = "the base URL is rendered";
                  ok =
                    c:
                    differs "http://127.0.0.1:8000/v1" c.systemd.services.opennutrition.environment.OPENAI_COMPAT_BASE_URL;
                }
                {
                  label = "the API key is rendered";
                  ok = c: differs "compat-key" c.systemd.services.opennutrition.environment.OPENAI_COMPAT_API_KEY;
                }
                {
                  label = "third-party is flagged";
                  ok = c: differs "1" c.systemd.services.opennutrition.environment.AI_IS_THIRD_PARTY;
                }
                {
                  label = "the timeout renders in ms";
                  ok = c: differs "120000" c.systemd.services.opennutrition.environment.AI_TIMEOUT_MS;
                }
              ];
            }

            # A custom dataDir: systemd's StateDirectory only lives under
            # /var/lib, so the default and this branch are different mechanisms.
            {
              label = "custom dataDir";
              modules = [
                (opennutritionConfig {
                  dataDir = "/srv/opennutrition";
                })
              ];
              expect = [
                {
                  label = "StateDirectory is not misapplied";
                  ok = c: (c.systemd.services.opennutrition.serviceConfig.StateDirectory or null) == null;
                }
                {
                  label = "the tmpfiles rules create it";
                  ok =
                    c:
                    builtins.elem "d /srv/opennutrition 0750 opennutrition opennutrition - -" c.systemd.tmpfiles.rules
                    && builtins.elem "d /srv/opennutrition/uploads 0750 opennutrition opennutrition - -" c.systemd.tmpfiles.rules;
                }
                {
                  label = "the unit may write it";
                  ok =
                    c: builtins.elem "/srv/opennutrition" c.systemd.services.opennutrition.serviceConfig.ReadWritePaths;
                }
                {
                  label = "uploads follow the dataDir";
                  ok =
                    c: differs "/srv/opennutrition/uploads" c.systemd.services.opennutrition.environment.UPLOAD_DIR;
                }
              ];
            }

            # The optional managed vhost: the routes are the serving contract
            # (serving.nix), so what this pins is that it renders.
            {
              label = "nginx managed for you";
              modules = [
                (opennutritionConfig {
                  appUrl = "https://nutrition.example.com";
                  nginx.enable = true;
                })
              ];
              expect = [
                {
                  label = "nginx is enabled with it";
                  ok = c: c.services.nginx.enable;
                }
                {
                  label = "the vhost defaults to the appUrl host";
                  ok = c: c.services.nginx.virtualHosts ? "nutrition.example.com";
                }
                {
                  label = "everything proxies to the port";
                  ok =
                    c:
                    differs "http://127.0.0.1:3000"
                      c.services.nginx.virtualHosts."nutrition.example.com".locations."/".proxyPass;
                }
                {
                  label = "the upload body size allows the app's maximum";
                  ok =
                    c:
                    lib.hasInfix "client_max_body_size 11M"
                      c.services.nginx.virtualHosts."nutrition.example.com".locations."/".extraConfig;
                }
              ];
            }

            # The nginx TLS path: enableACME pulls in the certificate and forceSSL.
            {
              label = "nginx with certificates";
              modules = [
                (opennutritionConfig {
                  appUrl = "https://nutrition.example.com";
                  nginx.enable = true;
                  nginx.enableACME = true;
                })
              ];
              expect = [
                {
                  label = "the vhost takes certificates";
                  ok = c: c.services.nginx.virtualHosts."nutrition.example.com".enableACME == true;
                }
                {
                  label = "and forces TLS";
                  ok = c: c.services.nginx.virtualHosts."nutrition.example.com".forceSSL == true;
                }
              ];
            }

            # A user who brings their own nginx: the module must leave it exactly
            # as configured.
            {
              label = "a user's own nginx";
              modules = [
                (opennutritionConfig { })
                {
                  services.nginx = {
                    enable = true;
                    virtualHosts."other.example.com".root = "/srv/other";
                  };
                }
              ];
              expect = [
                {
                  label = "their nginx stays enabled";
                  ok = c: c.services.nginx.enable;
                }
                {
                  label = "their vhost survives";
                  ok = c: c.services.nginx.virtualHosts ? "other.example.com";
                }
                {
                  label = "their root survives";
                  ok = c: differs "/srv/other" c.services.nginx.virtualHosts."other.example.com".root;
                }
              ];
            }

            # The environmentFile escape hatch.
            {
              label = "environmentFile";
              modules = [
                (opennutritionConfig { environmentFile = "/run/opennutrition/env"; })
              ];
              expect = [
                {
                  label = "systemd reads the file";
                  ok =
                    c:
                    builtins.elem "/run/opennutrition/env" c.systemd.services.opennutrition.serviceConfig.EnvironmentFile;
                }
              ];
            }

            # The firewall knob (and its uselessness on loopback).
            {
              label = "openFirewall";
              modules = [
                (opennutritionConfig {
                  listenAddress = "0.0.0.0";
                  openFirewall = true;
                })
              ];
              expect = [
                {
                  label = "the port is open";
                  ok = c: builtins.elem 3000 c.networking.firewall.allowedTCPPorts;
                }
              ];
            }

            # Configurations that must NOT evaluate. The module guards its
            # invariants with assertions; each demand names the config.
            {
              label = "environment and environmentFile are mutually exclusive";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig {
                  environment.FOO = "1";
                  environmentFile = "/run/opennutrition/env";
                })
              ];
            }
            {
              label = "an external URL with createLocally";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig {
                  database.createLocally = true;
                  database.url = "postgres://opennutrition@db.example.com/opennutrition";
                })
              ];
            }
            {
              label = "no URL without createLocally";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig {
                  database.createLocally = false;
                })
              ];
            }
            {
              label = "password and passwordFile are mutually exclusive";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig {
                  database.password = "pw";
                  database.passwordFile = "/run/agenix/opennutrition-db";
                })
              ];
            }
            {
              label = "an empty nginx hostName";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig {
                  nginx.enable = true;
                  nginx.hostName = "";
                })
              ];
            }
            {
              label = "enableACME without nginx";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig { nginx.enableACME = true; })
              ];
            }
            {
              label = "openFirewall on a loopback port";
              failsToEvaluate = true;
              modules = [
                (opennutritionConfig { openFirewall = true; })
              ];
            }
          ];
        };
      in
      {
        packages = opennutritionPackages // {
          default = opennutritionPackages.opennutrition;
        };

        apps.opennutrition = {
          type = "app";
          meta.description = "Run openNutrition locally — the server on pglite (no PostgreSQL needed) behind a throwaway Caddy";
          # Runs the full local stack: the Next.js standalone server with an
          # in-process pglite database, behind a throwaway Caddy. Defaults to
          # http://localhost:8080; env vars override ports/data. The routes are
          # the serving contract (serving.nix) — the same one the module's nginx
          # vhost renders.
          program = "${pkgs.writeShellScript "opennutrition" ''
            set -euo pipefail

            DATA_DIR=''${OPENNUTRITION_DATA_DIR:-/tmp/opennutrition-data}
            API_PORT=''${OPENNUTRITION_API_PORT:-3000}
            WEB_PORT=''${OPENNUTRITION_WEB_PORT:-8080}
            mkdir -p "$DATA_DIR/uploads"

            # pglite: an in-process PostgreSQL (WASM), migrated on first start —
            # the zero-setup path the project documents for development.
            export DATABASE_URL="pglite:$DATA_DIR/pglite"
            export UPLOAD_DIR="$DATA_DIR/uploads"
            export APP_URL="http://localhost:$WEB_PORT"
            export PORT="$API_PORT"
            export HOSTNAME=127.0.0.1

            ${opennutritionPackages.opennutrition}/bin/opennutrition &
            API_PID=$!

            CFGDIR=$(mktemp -d)
            CGFILE="$CFGDIR/Caddyfile"
            cleanup() {
              rm -rf "$CFGDIR"
              kill "$API_PID" 2>/dev/null || true
            }
            trap cleanup EXIT

            cat > "$CGFILE" <<EOF
            {
              admin off
            }

            :$WEB_PORT {
            ${(import ./serving.nix {
              port = "$API_PORT";
              clientMaxBodySizeMb = 11;
            }).caddySite
            }
            }
            EOF

            echo "openNutrition running at http://localhost:$WEB_PORT (API on :$API_PORT, data in $DATA_DIR) — Ctrl-C to stop"
            ${pkgs.caddy}/bin/caddy run --config "$CGFILE"
          ''}";
        };

        apps.default = self.apps.${system}.opennutrition;

        checks = pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          # Evaluates the module against the scenarios above and asserts the
          # resulting services/users/database/nginx state, environment, sandbox
          # and TLS config — plus the configurations that must fail to evaluate
          # and a check that the docs' option → environment table names every
          # variable the module sets.
          nixos-module-eval = moduleCheck;
          # Boots a NixOS VM and exercises the full HTTP contract (database,
          # migrations, server, the managed nginx vhost).
          opennutrition-nixos-test = import ./tests.nix {
            inherit pkgs;
            modules = [ opennutritionNixOSModule ];
          };
        };

        formatter = pkgs.nixfmt;

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            nodejs_22
            coreutils
            git
          ];
          shellHook = ''
            echo "openNutrition dev shell (Node.js $(node --version))"
            echo "  npm install && npm run dev          # next dev on :3000"
            echo "  npm run build && npm start          # the standalone server"
            echo "  nix run .#opennutrition            # the whole stack, no setup"
          '';
        };
      }
    )
    // {
      # Wraps the module so NixOS configurations using it get openNutrition
      # packages built from this flake's LOCKED nixpkgs input. Importing
      # contrib/nix/opennutrition.nix directly falls back to the importing
      # system's nixpkgs.
      nixosModules.opennutrition =
        { pkgs, ... }:
        {
          imports = [ ./opennutrition.nix ];
          _module.args.opennutritionPkgs = self.packages.${pkgs.stdenv.hostPlatform.system} or null;
        };
      nixosModules.default = self.nixosModules.opennutrition;

      # The VM integration test is exposed per-system as
      # `checks.opennutrition-nixos-test` (Linux), not as a top-level `nixosTests`
      # output — Nix does not recognise that output name and emits a warning for
      # it.
    };
}
