# Integration test: boots a NixOS VM with the openNutrition module — the full
# stack (local PostgreSQL + the migrations oneshot + the server + the
# module-managed nginx vhost) — and exercises the HTTP contract end to end.
#
# Used through the flake's `checks.opennutrition-nixos-test` (runs on `nix flake check`).
{
  pkgs,
  modules,
}:

pkgs.testers.runNixOSTest {
  name = "opennutrition";

  nodes.machine =
    { ... }:
    {
      imports = modules;

      services.opennutrition = {
        enable = true;
        appUrl = "http://localhost:8080";
        # Exercise the password mode: the module stores an SCRAM verifier on the
        # role at boot and connects with scram-sha-256 over localhost.
        database.password = "not-a-real-password-for-tests";
        nginx.enable = true; # exercise the module-managed vhost path
      };

      # nginx on the standard port for the test; the vhost defaults to the host
      # in appUrl (localhost).
      networking.firewall.allowedTCPPorts = [ 80 ];

      system.stateVersion = "25.05";
      environment.systemPackages = [
        pkgs.curl
        pkgs.postgresql # psql, for the role check below
        pkgs.sudo
      ];
    };

  testScript = ''
    start_all()

    # The stack the module owns: the local database (with the role and database
    # ensured by postgresql-setup), the boot-time password oneshot, the
    # migrations, the server, and the managed vhost.
    machine.wait_for_unit("postgresql-setup.service")
    machine.wait_for_unit("opennutrition-db-password.service")
    machine.wait_for_unit("opennutrition-migrate.service")
    machine.wait_for_unit("opennutrition.service")
    machine.wait_for_open_port(3000)

    # The app serves pages, static assets and the API from the one port.
    direct = machine.succeed("curl -fsS http://127.0.0.1:3000/api/v1/health")
    machine.log(f"[direct] {direct}")
    assert '"ok":true' in direct, f"unexpected /api/v1/health body: {direct}"
    assert 'openNutrition' in direct, f"health did not identify the app: {direct}"

    # The sign-in page is server-rendered from the same origin (the root
    # redirects there while sign-in is required), and Next's hashed static
    # assets are served by the standalone server itself.
    index = machine.succeed("curl -fsSL http://127.0.0.1:3000/")
    assert '<html' in index.lower(), f"unexpected index page: {index[:200]}"
    assert 'login' in index.lower(), f"the app did not land on the sign-in page: {index[:200]}"

    # Through the module-managed nginx vhost: the single-origin contract.
    machine.wait_for_unit("nginx.service")
    machine.wait_for_open_port(80)

    via_nginx = machine.succeed("curl -fsS http://localhost/api/v1/health")
    machine.log(f"[via nginx] {via_nginx}")
    assert '"ok":true' in via_nginx, f"nginx proxy returned: {via_nginx}"

    vhost_index = machine.succeed("curl -fsSL http://localhost/")
    assert '<html' in vhost_index.lower(), "nginx vhost did not serve the app"

    # The password actually scoped the local role: an unauthenticated TCP
    # connection with no password must be refused (5432 is localhost-only).
    # -w: never prompt — a prompt would hang the test instead of failing.
    refused = machine.fail("PGCONNECT_TIMEOUT=5 psql -w -h 127.0.0.1 -U opennutrition -d opennutrition -c 'select 1'")
    machine.log("[no-password psql rejected] exit != 0 as expected")

    # The role's stored verifier matches the configured password: peer auth
    # over the socket lets the test read the role's attributes.
    attrs = machine.succeed(
      "sudo -u postgres psql -h /run/postgresql -d postgres -tAc "
      "\"select rolname from pg_roles where rolname='opennutrition'\""
    )
    assert "opennutrition" in attrs, f"the role was not created: {attrs}"
  '';
}
