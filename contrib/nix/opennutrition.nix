{
  config,
  lib,
  pkgs,
  # Injected by the flake (see nixosModules.opennutrition in flake.nix) so module
  # users get packages built from the flake's *locked* nixpkgs input. Falls back
  # to this system's nixpkgs (via _module.args below) when the module file is
  # imported directly (imports = [ .../opennutrition.nix ]).
  opennutritionPkgs,
  ...
}:

let
  cfg = config.services.opennutrition;

  # The package set when the module is imported without the flake's wrapper.
  hostOpennutritionPkgs = import ./default.nix { inherit pkgs; };

  defaultOpennutritionPkgs =
    if opennutritionPkgs != null then opennutritionPkgs else hostOpennutritionPkgs;

  # The default set carries every component; a user-supplied partial set (e.g.
  # only a cached opennutrition) is merged over it, so overriding one package
  # never drops the others.
  packages = defaultOpennutritionPkgs // cfg.package;

  # The nginx vhost's server name when the operator leaves it unset: the host of
  # appUrl, which is the address passkeys are bound to.
  defaultHostName =
    let
      m = builtins.match "[a-zA-Z0-9+.-]+://([^/:]+).*" cfg.appUrl;
    in
    if m == null then "localhost" else builtins.head m;

  # --- the database ------------------------------------------------------------
  # The app connects with a postgres:// URL and nothing else, and the driver it
  # uses (postgres.js) cannot express a unix socket in a URL, so a local database
  # is reached over TCP on 127.0.0.1. NixOS's postgres module creates the role
  # with peer authentication over the socket (services.postgresql.ensureUsers),
  # so the local setup needs no password unless the operator wants one:
  #
  #   database.password        the module stores an SCRAM verifier on the role at
  #                           activation, and scram-sha-256 becomes the localhost
  #                           hba method; the password is visible in the store
  #                           and in the unit file, so this is the convenience
  #                           mode, not the secret-hygiene one.
  #   database.passwordFile    the same, but the password lives in a file (agenix,
  #                           sops-nix) the app reads as PGPASSWORD; the role's
  #                           verifier is set from the file at boot.
  #   neither                 the module allows password-free localhost access
  #                           (trust) for its single-box zero-config mode.
  dbPasswordAuth = cfg.database.password != "" || cfg.database.passwordFile != "";

  # The password in the URL must be escaped — any of : / @ ? # would end it.
  dbPasswordInUrl = lib.optionalString (cfg.database.password != "") (
    ":" + lib.escapeURL cfg.database.password
  );

  databaseUrl =
    if cfg.database.url != "" then
      cfg.database.url
    else
      "postgres://${cfg.database.user}${dbPasswordInUrl}@127.0.0.1:${toString config.services.postgresql.settings.port}/${cfg.database.name}";

  # The oneshot that stores the role's SCRAM verifier at activation, as the
  # postgres system user (peer auth on the socket). Where the password comes
  # from reaches the script through its environment (OPENNUTRITION_DB_*) rather
  # than baked into it, so the wiring is visible in the evaluated config — and a
  # passwordFile has to be readable by the postgres user.
  dbPasswordScript = pkgs.writeShellApplication {
    name = "opennutrition-db-password";
    # The unit runs as the postgres system user, whose PATH is systemd's
    # default — psql has to come along explicitly. The system's own package,
    # so the client always matches the server it talks to over the socket.
    runtimeInputs = [ config.services.postgresql.finalPackage ];
    text = ''
      if [ -n "''${OPENNUTRITION_DB_PASSWORD_FILE:-}" ]; then
        pw="$(cat "$OPENNUTRITION_DB_PASSWORD_FILE")"
      else
        pw="$OPENNUTRITION_DB_PASSWORD"
      fi
      # The SQL goes through psql's main loop (stdin) rather than -c: only the
      # main loop interpolates :variables, and -c sends its string to the
      # server verbatim.
      psql -h /run/postgresql -d postgres \
        -v pw="$pw" \
        -v role="$OPENNUTRITION_DB_ROLE" <<'SQL'
      ALTER USER :"role" WITH PASSWORD :'pw'
      SQL
    '';
  };

  # --- the unit environment ----------------------------------------------------
  # Every variable the app's config schema (src/server/config.ts) reads, mapped
  # from the module's options. Variables the schema treats as optional are left
  # off the unit when unset (null is filtered below), so the app's own defaults
  # apply. The docs' option -> environment table (docs/NIX.md) is held against
  # exactly this attrset by the flake's module check.
  appEnv = lib.filterAttrs (_: v: v != null) {
    # server
    PORT = toString cfg.port;
    HOSTNAME = cfg.listenAddress;
    NODE_ENV = "production";
    NEXT_TELEMETRY_DISABLED = "1";
    APP_URL = cfg.appUrl;
    RP_ID = cfg.rpId;
    SESSION_DAYS = toString cfg.sessionDays;
    REGISTRATION_OPEN = if cfg.registrationOpen then "1" else "0";
    LOGIN_REQUIRED = if cfg.loginRequired then "1" else "0";
    COOKIE_SECURE = cfg.cookieSecure;
    TRUST_PROXY = if cfg.trustProxy then "1" else "0";
    REGISTER_LIMIT_PER_HOUR = toString cfg.registerLimitPerHour;

    # database
    DATABASE_URL = databaseUrl;
    DATABASE_POOL_MAX = toString cfg.database.poolMax;

    # privacy page
    PRIVACY_OPERATOR = if cfg.privacy.operator != "" then cfg.privacy.operator else null;
    PRIVACY_CONTACT = if cfg.privacy.contact != "" then cfg.privacy.contact else null;
    PRIVACY_BACKUP_RETENTION =
      if cfg.privacy.backupRetention != "" then cfg.privacy.backupRetention else null;

    # openGym link (body weight, read-only)
    OPENGYM_URL = if cfg.openGym.url != "" then cfg.openGym.url else null;
    INTEGRATION_ORIGINS =
      if cfg.openGym.integrationOrigins != [ ] then
        lib.concatStringsSep "," cfg.openGym.integrationOrigins
      else
        null;

    # food data sources
    OFF_ENABLED = if cfg.off.enabled then "1" else "0";
    OFF_BASE_URL = cfg.off.baseUrl;
    OFF_USER_AGENT = cfg.off.userAgent;
    OFF_TIMEOUT_MS = toString cfg.off.timeoutMs;
    USDA_ENABLED = if cfg.usda.enabled then "1" else "0";
    USDA_BASE_URL = cfg.usda.baseUrl;
    USDA_API_KEY = if cfg.usda.apiKey != "" then cfg.usda.apiKey else null;
    DSLD_ENABLED = if cfg.dsld.enabled then "1" else "0";
    DSLD_BASE_URL = cfg.dsld.baseUrl;
    COMMERCIAL_BARCODE_PROVIDER =
      if cfg.commercialBarcode.provider != "" then cfg.commercialBarcode.provider else null;
    COMMERCIAL_BARCODE_API_KEY =
      if cfg.commercialBarcode.apiKey != "" then cfg.commercialBarcode.apiKey else null;

    # AI meal photos
    AI_PROVIDER = cfg.ai.provider;
    ANTHROPIC_API_KEY = if cfg.ai.anthropicApiKey != "" then cfg.ai.anthropicApiKey else null;
    ANTHROPIC_MODEL = cfg.ai.anthropicModel;
    CLAUDE_CODE_BRIDGE_URL =
      if cfg.ai.claudeCodeBridgeUrl != "" then cfg.ai.claudeCodeBridgeUrl else null;
    CLAUDE_CODE_BRIDGE_SECRET =
      if cfg.ai.claudeCodeBridgeSecret != "" then cfg.ai.claudeCodeBridgeSecret else null;
    OLLAMA_BASE_URL = cfg.ai.ollamaBaseUrl;
    OLLAMA_MODEL = cfg.ai.ollamaModel;
    OPENAI_COMPAT_BASE_URL =
      if cfg.ai.openaiCompatBaseUrl != "" then cfg.ai.openaiCompatBaseUrl else null;
    OPENAI_COMPAT_API_KEY = if cfg.ai.openaiCompatApiKey != "" then cfg.ai.openaiCompatApiKey else null;
    OPENAI_COMPAT_MODEL = cfg.ai.openaiCompatModel;
    AI_TIMEOUT_MS = toString cfg.ai.timeoutMs;
    AI_INLINE_WAIT_MS = toString cfg.ai.inlineWaitMs;
    AI_IS_THIRD_PARTY = if cfg.ai.isThirdParty then "1" else "0";

    # uploads
    UPLOAD_DIR = cfg.uploads.dir;
    MAX_UPLOAD_MB = toString cfg.uploads.maxMb;

    # reminder loops (src/instrumentation.ts reads this; it is not in .env.example)
    REMINDERS = if cfg.reminders then "on" else "off";
  };

  # Hardening shared by the server, the migration oneshot and the database
  # password oneshot — they all touch the same data and nothing else.
  serviceHardening = {
    NoNewPrivileges = true;
    ProtectSystem = "strict";
    ProtectHome = true;
    PrivateTmp = true;
    PrivateDevices = true;
    ProtectKernelTunables = true;
    ProtectKernelModules = true;
    ProtectKernelLogs = true;
    ProtectControlGroups = true;
    ProtectHostname = true;
    ProtectClock = true;
    RestrictNamespaces = true;
    RestrictSUIDSGID = true;
    RestrictRealtime = true;
    LockPersonality = true;
    RemoveIPC = true;
    UMask = "0077";
    CapabilityBoundingSet = "";
    SystemCallArchitectures = "native";
    # A network service: TCP/UDP sockets for HTTP and the outbound food-data
    # lookups, Unix sockets for the local PostgreSQL, netlink for glibc's
    # interface enumeration.
    RestrictAddressFamilies = [
      "AF_INET"
      "AF_INET6"
      "AF_UNIX"
      "AF_NETLINK"
    ];
    SystemCallFilter = [
      "@system-service"
      "~@privileged"
    ];
  };

  # systemd's StateDirectory only lives under /var/lib; a custom dataDir is
  # created by the tmpfiles rule instead (and the unit may write it through
  # ReadWritePaths).
  defaultDataDir = builtins.toString cfg.dataDir == "/var/lib/opennutrition";

  # The list of units the server waits for, and pulls in: the database password
  # oneshot (when a password is configured) and the migrations oneshot.
  preUnits =
    lib.optional (cfg.database.createLocally && dbPasswordAuth) "opennutrition-db-password.service"
    ++ lib.optional (
      cfg.database.createLocally && cfg.database.runMigrations
    ) "opennutrition-migrate.service";
in
{
  imports = [
    (lib.mkIf cfg.enable {
      systemd.tmpfiles.rules = [
        # The uploads directory (meals photos users choose to keep) lives under
        # dataDir, which StateDirectory creates only for the default path.
        "d ${cfg.uploads.dir} 0750 opennutrition opennutrition - -"
      ]
      ++ lib.optional (!defaultDataDir) "d ${cfg.dataDir} 0750 opennutrition opennutrition - -";
    })
  ];

  options.services.opennutrition = {
    enable = lib.mkEnableOption "openNutrition self-hosted food, supplement and body-weight tracker";

    package = lib.mkOption {
      type = lib.types.attrsOf lib.types.package;
      default = defaultOpennutritionPkgs;
      defaultText = lib.literalExpression ''
        the flake's packages (built from its locked nixpkgs) when the module comes from the
        flake; otherwise built from this system's nixpkgs
      '';
      description = "opennutrition package set (typically the flake output).";
    };

    dataDir = lib.mkOption {
      type = lib.types.path;
      default = "/var/lib/opennutrition";
      description = ''
        Persistent data directory. The PostgreSQL database lives in its own
        dataDir when `database.createLocally` is on; this directory holds the
        retained meal photos (UPLOAD_DIR) and, in pglite mode, the database
        itself.
      '';
    };

    port = lib.mkOption {
      type = lib.types.port;
      default = 3000;
      description = "Port the server listens on (internal — reach it through your reverse proxy, or open the firewall).";
    };

    listenAddress = lib.mkOption {
      type = lib.types.str;
      default = "127.0.0.1";
      example = "0.0.0.0";
      description = ''
        Address the server binds (HOSTNAME). Defaults to loopback, the safe
        choice behind a reverse proxy on the same machine; set `0.0.0.0` (and
        `openFirewall = true`) to serve the network directly.
      '';
    };

    openFirewall = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Open the firewall for the server port (only useful with a non-loopback listenAddress).";
    };

    appUrl = lib.mkOption {
      type = lib.types.str;
      default = "http://localhost:${toString cfg.port}";
      example = "https://nutrition.example.com";
      description = ''
        Public URL of this server (APP_URL). Passkeys are bound to it, so it
        must be exactly the address people open — decide it before accounts are
        created. https:// URLs make session cookies Secure.
      '';
    };

    rpId = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "nutrition.example.com";
      description = ''
        WebAuthn relying party ID (RP_ID), a bare hostname. Defaults to the host
        in appUrl; set it to the shared parent domain to reuse passkeys with
        openGym on a sibling subdomain.
      '';
    };

    sessionDays = lib.mkOption {
      type = lib.types.ints.unsigned;
      default = 30;
      description = "Days a sign-in lasts (sliding).";
    };

    registrationOpen = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Allow new accounts. The first account is always allowed and becomes the
        admin. Set false for invite-only: the admin issues one-time codes in
        Settings, Account, Invites (or with `opennutrition-invite`). Recommended
        on a server the internet can reach.
      '';
    };

    loginRequired = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Keep sign-in on. `false` removes the sign-in screen entirely: whoever
        can reach the server is its one user. Only for a server nothing but you
        can reach (home network, VPN) — never with a public appUrl.
      '';
    };

    cookieSecure = lib.mkOption {
      type = lib.types.enum [
        "auto"
        "true"
        "false"
      ];
      default = "auto";
      description = "Secure session cookies: `auto` decides from appUrl, `true`/`false` force.";
    };

    trustProxy = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Let the rate limits read the client address from the headers a proxy
        sets (TRUST_PROXY). Defaults to true because a NixOS deployment fronts
        the server with a reverse proxy. Set false only if the port is directly
        reachable, where those headers could be spoofed.
      '';
    };

    registerLimitPerHour = lib.mkOption {
      type = lib.types.ints.unsigned;
      default = 5;
      description = "New accounts per IP and hour (rate limit).";
    };

    reminders = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Run the in-process reminder loops (fasting, water, supplements, weekly
        summary).
      '';
    };

    environment = lib.mkOption {
      type = lib.types.attrsOf lib.types.str;
      default = { };
      description = ''
        Extra environment variables set on the opennutrition systemd unit.
        Useful for variables the module does not manage yet. Variables this
        module derives from its own options take precedence. Mutually exclusive
        with environmentFile.
      '';
    };

    environmentFile = lib.mkOption {
      type = lib.types.str;
      default = "";
      description = ''
        Path to an env file (KEY=VALUE per line) read by the opennutrition
        systemd unit. Mutually exclusive with environment. With
        `database.passwordFile` set, that file is read too.
      '';
    };

    database = {
      createLocally = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = ''
          Create and own the database on this machine's PostgreSQL
          (services.postgresql gets the role, the database and the pg_trgm
          extension the migrations need). Set false and provide `database.url`
          to point at a server elsewhere.
        '';
      };

      name = lib.mkOption {
        type = lib.types.str;
        default = "opennutrition";
        description = "Local database name.";
      };

      user = lib.mkOption {
        type = lib.types.str;
        default = "opennutrition";
        description = ''
          Local database role name. With peer authentication it also names the
          system user connecting over the socket.
        '';
      };

      url = lib.mkOption {
        type = lib.types.str;
        default = "";
        example = "postgres://opennutrition:secret@db.example.com:5432/opennutrition";
        description = ''
          Full DATABASE_URL for an external database (createLocally must be
          false).
        '';
      };

      password = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = ''
          Password for the local role. Visible in the Nix store and the unit
          file; prefer `passwordFile` when the store is public. An empty value
          keeps the local database on trust for 127.0.0.1 (single-box mode).
        '';
      };

      passwordFile = lib.mkOption {
        type = lib.types.str;
        default = "";
        example = "/run/agenix/opennutrition-db-password";
        description = ''
          Path to an env-format file (PGPASSWORD=... — a sops-nix template or
          agenix secret) holding the local role's password. The app reads it as
          PGPASSWORD, and the boot-time oneshot that stores the role's SCRAM
          verifier runs as the postgres user, so that user must be able to read
          the file.
        '';
      };

      poolMax = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 10;
        description = "Max PostgreSQL connections per server process.";
      };

      runMigrations = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = ''
          Apply the drizzle migrations from a oneshot service before the server
          starts. Turn off to migrate yourself (opennutrition-migrate, or
          AUTO_MIGRATE through the environment escape hatch).
        '';
      };
    };

    privacy = {
      operator = lib.mkOption {
        type = lib.types.str;
        default = "";
        example = "Jane Doe";
        description = "Who runs this server, shown on /privacy.";
      };

      contact = lib.mkOption {
        type = lib.types.str;
        default = "";
        example = "jane@example.com";
        description = "How to reach the operator, shown on /privacy.";
      };

      backupRetention = lib.mkOption {
        type = lib.types.str;
        default = "";
        example = "30 days";
        description = "How long backups keep data after an account is deleted, shown on /privacy.";
      };
    };

    openGym = {
      url = lib.mkOption {
        type = lib.types.str;
        default = "";
        example = "https://gym.example.com";
        description = ''
          openGym server suggested when linking body weight. Empty = guessed
          from appUrl (gym.<your domain>). openGym is only read from.
        '';
      };

      integrationOrigins = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [ ];
        example = [ "https://gym.example.com" ];
        description = ''
          Browser origins allowed on the integration routes, as a list.
          Defaults to the origin of openGym.url.
        '';
      };
    };

    off = {
      enabled = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Live barcode lookups and explicit online search in Open Food Facts (ODbL data).";
      };

      baseUrl = lib.mkOption {
        type = lib.types.str;
        default = "https://world.openfoodfacts.org";
        description = "Open Food Facts API base URL.";
      };

      userAgent = lib.mkOption {
        type = lib.types.str;
        default = "opennutrition/0.3.0 (self-hosted; https://github.com/DuarteSantos8/openNutrition)";
        description = ''
          Open Food Facts asks every app to identify itself: put a real contact
          in here or lookups may be refused.
        '';
      };

      timeoutMs = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 6000;
        description = "Open Food Facts request timeout in milliseconds.";
      };
    };

    usda = {
      enabled = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "USDA FoodData Central live search (free key; bulk imports work without one).";
      };

      apiKey = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "USDA FoodData Central API key.";
      };

      baseUrl = lib.mkOption {
        type = lib.types.str;
        default = "https://api.nal.usda.gov/fdc/v1";
        description = "USDA FoodData Central API base URL.";
      };
    };

    dsld = {
      enabled = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "NIH Dietary Supplement Label Database search (public domain).";
      };

      baseUrl = lib.mkOption {
        type = lib.types.str;
        default = "https://api.ods.od.nih.gov/dsld/v9";
        description = "DSLD API base URL.";
      };
    };

    commercialBarcode = {
      provider = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "Optional commercial barcode provider slot (see docs/data-sources.md). Empty = none.";
      };

      apiKey = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "API key for the commercial barcode provider.";
      };
    };

    ai = {
      provider = lib.mkOption {
        type = lib.types.enum [
          "none"
          "ollama"
          "openai-compatible"
          "anthropic"
          "mock"
        ];
        default = "none";
        description = ''
          AI meal-photo analysis provider. none = off (default); ollama = a
          local Ollama; anthropic = Claude's API (billed per photo);
          openai-compatible = any /chat/completions endpoint that accepts
          images. mock = canned answer, tests only.
        '';
      };

      anthropicApiKey = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "Anthropic API key (console.anthropic.com — not a Claude.ai login). Can also be set in the app.";
      };

      anthropicModel = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "claude-opus-5-5";
        description = "Anthropic model override. null keeps the app's choice.";
      };

      claudeCodeBridgeUrl = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = ''
          Claude Code on this server (scripts/claude-code-bridge.mjs): its
          address. Only the admin's own photos may be switched to it, in the
          app.
        '';
      };

      claudeCodeBridgeSecret = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "Shared secret for the Claude Code bridge.";
      };

      ollamaBaseUrl = lib.mkOption {
        type = lib.types.str;
        default = "http://localhost:11434";
        description = "Ollama base URL. On NixOS, services.ollama listens on 127.0.0.1:11434 by default.";
      };

      ollamaModel = lib.mkOption {
        type = lib.types.str;
        default = "gemma3:4b";
        description = "Ollama vision model (any vision-capable tag; gemma3:4b runs on a plain CPU).";
      };

      openaiCompatBaseUrl = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "Any /chat/completions endpoint that accepts images (vLLM, LM Studio, llama.cpp, a hosted API).";
      };

      openaiCompatApiKey = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "API key for the openai-compatible provider.";
      };

      openaiCompatModel = lib.mkOption {
        type = lib.types.str;
        default = "";
        description = "Model name for the openai-compatible provider.";
      };

      timeoutMs = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 120000;
        description = "Timeout for one AI request, in milliseconds.";
      };

      inlineWaitMs = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 20000;
        description = "How long the upload waits for the answer before the page switches to polling.";
      };

      isThirdParty = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Treat the provider as third party: users must opt in before photos are sent. openai-compatible providers are always treated as third party.";
      };
    };

    uploads = {
      dir = lib.mkOption {
        type = lib.types.path;
        default = "${cfg.dataDir}/uploads";
        description = ''
          Where retained meal photos are stored. Users choose retention per
          account; by default nothing is kept (photos are deleted right away).
        '';
      };

      maxMb = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 10;
        description = ''
          Max size for one uploaded photo, in MB (MAX_UPLOAD_MB). The
          module-managed nginx vhost allows a little more than this per request.
        '';
      };
    };

    nginx = {
      enable = lib.mkEnableOption "an nginx virtualHost for openNutrition, managed via services.nginx";

      hostName = lib.mkOption {
        type = lib.types.str;
        default = defaultHostName;
        description = "Server name the nginx virtualHost listens on (defaults to the host in appUrl).";
      };

      enableACME = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = ''
          Serve openNutrition over TLS with a Let's Encrypt certificate
          (services.nginx enableACME + forceSSL). Also requires
          security.acme.acceptTerms = true in your configuration.
        '';
      };
    };
  };

  config = lib.mkMerge [
    {
      # Fallback for opennutritionPkgs when the module is imported directly (no
      # flake wrapper): build the packages from this system's nixpkgs. The
      # flake's wrapper supplies the same argument at higher priority with
      # packages from its locked nixpkgs.
      _module.args.opennutritionPkgs = lib.mkDefault hostOpennutritionPkgs;

      assertions = [
        {
          assertion = cfg.environment == { } || cfg.environmentFile == "";
          message = "services.opennutrition.environment and services.opennutrition.environmentFile are mutually exclusive; use only one.";
        }
        {
          assertion = cfg.database.url == "" || !cfg.database.createLocally;
          message = "services.opennutrition.database.url is for an external database; set database.createLocally = false to use it.";
        }
        {
          assertion = cfg.database.url != "" || cfg.database.createLocally;
          message = "services.opennutrition.database.url must be set when database.createLocally is false.";
        }
        {
          assertion = cfg.database.password == "" || cfg.database.passwordFile == "";
          message = "services.opennutrition.database.password and services.opennutrition.database.passwordFile are mutually exclusive; use only one.";
        }
        {
          assertion = !cfg.nginx.enable || cfg.nginx.hostName != "";
          message = "services.opennutrition.nginx.hostName must be set when services.opennutrition.nginx.enable is true.";
        }
        {
          assertion = !cfg.nginx.enableACME || cfg.nginx.enable;
          message = "services.opennutrition.nginx.enable must be true to use services.opennutrition.nginx.enableACME.";
        }
        {
          assertion = !cfg.openFirewall || (cfg.listenAddress != "127.0.0.1" && cfg.listenAddress != "::1");
          message = "services.opennutrition.openFirewall only has an effect with a non-loopback listenAddress.";
        }
      ];
    }
    (lib.mkIf cfg.enable (
      lib.mkMerge [
        {
          users.users.opennutrition = {
            isSystemUser = true;
            group = "opennutrition";
            description = "openNutrition service user";
          };

          users.groups.opennutrition = { };

          systemd.services.opennutrition = {
            description = "openNutrition server";
            after = [
              "network.target"
            ]
            ++ lib.optional cfg.database.createLocally "postgresql-setup.service"
            ++ preUnits;
            requires = preUnits;
            wantedBy = [ "multi-user.target" ];
            environment = cfg.environment // appEnv;
            serviceConfig = lib.mkMerge [
              {
                ExecStart = "${packages.opennutrition}/bin/opennutrition";
                User = "opennutrition";
                Group = "opennutrition";
                Restart = "on-failure";
                RestartSec = 5;
                ReadWritePaths = [ cfg.dataDir ];
              }
              serviceHardening
              (lib.mkIf defaultDataDir {
                StateDirectory = "opennutrition";
                StateDirectoryMode = "0750";
              })
              {
                # The operator's env-file escape hatch, plus the database
                # password file (PGPASSWORD=...) when one is configured.
                EnvironmentFile =
                  lib.optional (cfg.environmentFile != "") cfg.environmentFile
                  ++ lib.optional (cfg.database.passwordFile != "") cfg.database.passwordFile;
              }
            ];
          };

          networking.firewall.allowedTCPPorts = lib.mkIf cfg.openFirewall [ cfg.port ];

          # The migrations oneshot: the same package.json script the Docker
          # tools image runs (`npm run db:migrate`), before the server starts.
          # It runs for a local and an external database alike.
          systemd.services.opennutrition-migrate = lib.mkIf cfg.database.runMigrations {
            description = "openNutrition database migrations (drizzle)";
            after = [
              "network.target"
            ]
            ++ lib.optional cfg.database.createLocally "postgresql-setup.service"
            ++ lib.optional (cfg.database.createLocally && dbPasswordAuth) "opennutrition-db-password.service";
            wants = lib.optional (
              cfg.database.createLocally && dbPasswordAuth
            ) "opennutrition-db-password.service";
            environment = appEnv;
            serviceConfig = {
              Type = "oneshot";
              RemainAfterExit = true;
              User = "opennutrition";
              Group = "opennutrition";
              ExecStart = "${packages.opennutrition-tools}/bin/opennutrition-migrate";
              ReadWritePaths = [ cfg.dataDir ];
            }
            // serviceHardening;
          };
        }
        # The local database: the role, the database and the pg_trgm extension the
        # first migration creates. The hba rules cover the app's TCP connection —
        # scram when the operator configured a password, trust otherwise.
        (lib.mkIf cfg.database.createLocally {
          services.postgresql = {
            enable = lib.mkDefault true;
            # pg_trgm — which drizzle/0000_extensions.sql creates and the food
            # name search uses — ships in the main postgresql package (contrib),
            # so no extensions = […] is needed here.
            ensureDatabases = [ cfg.database.name ];
            ensureUsers = [
              {
                name = cfg.database.user;
                ensureDBOwnership = true;
              }
            ];
            authentication = lib.mkBefore (
              if dbPasswordAuth then
                "# openNutrition connects over TCP with a password (scram-sha-256)\nhost all all 127.0.0.1/32 scram-sha-256"
              else
                "# openNutrition: single-box mode, no password for localhost\nhost all all 127.0.0.1/32 trust"
            );
          };

          # Store the role's SCRAM verifier from the configured password (or the
          # password file) whenever it changes. Runs over the socket as the
          # postgres user (peer), before the app and its migrations.
          systemd.services.opennutrition-db-password = lib.mkIf dbPasswordAuth {
            description = "Set the openNutrition PostgreSQL role password";
            after = [ "postgresql-setup.service" ];
            environment = {
              OPENNUTRITION_DB_ROLE = cfg.database.user;
            }
            // lib.optionalAttrs (cfg.database.password != "") {
              OPENNUTRITION_DB_PASSWORD = cfg.database.password;
            }
            // lib.optionalAttrs (cfg.database.passwordFile != "") {
              OPENNUTRITION_DB_PASSWORD_FILE = cfg.database.passwordFile;
            };
            serviceConfig = {
              Type = "oneshot";
              RemainAfterExit = true;
              User = "postgres";
              Group = "postgres";
              ExecStart = "${dbPasswordScript}/bin/opennutrition-db-password";
            }
            // serviceHardening;
          };
        })
        # The optional module-managed vhost: everything is proxied to the one
        # server port (see serving.nix — the same contract the `nix run` stack's
        # Caddyfile renders).
        (lib.mkIf cfg.nginx.enable {
          services.nginx = {
            enable = true;
            recommendedOptimisation = true;
            recommendedGzipSettings = true;
            recommendedProxySettings = true;
            virtualHosts.${cfg.nginx.hostName} = {
              locations =
                (import ./serving.nix {
                  port = cfg.port;
                  clientMaxBodySizeMb = cfg.uploads.maxMb + 1;
                }).nginxLocations;
            }
            // lib.optionalAttrs cfg.nginx.enableACME {
              enableACME = true;
              forceSSL = true;
            };
          };
        })
        # Without services.opennutrition.nginx.enable the module owns no web
        # server and leaves services.nginx alone: forcing it off here would shut
        # down a server's nginx for every other site on it.
      ]
    ))
  ];
}
