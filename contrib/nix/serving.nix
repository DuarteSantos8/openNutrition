# Where openNutrition's web-facing contract is stated — once.
#
# openNutrition is a single Next.js server: pages, hashed static assets and the
# /api/v1 routes all come from one port, so a reverse proxy forwards everything
# and keeps the origin single (WebAuthn passkeys are bound to exactly that
# origin — see docs/NIX.md). The two spellings below render the same contract:
# nginx for the module's optional managed vhost, Caddy for the `nix run` stack,
# so a header cannot reach one server and miss the other.
{
  port,
  # Meal photos may be up to MAX_UPLOAD_MB each; multipart framing needs a
  # little headroom over that.
  clientMaxBodySizeMb,
}:

{
  # nginx: the module-managed virtualHost's single location. Everything is
  # proxied — the standalone server serves its own static files — and the
  # proxy headers let the app read the client address (TRUST_PROXY).
  nginxLocations = {
    "/" = {
      proxyPass = "http://127.0.0.1:${toString port}";
      extraConfig = ''
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Clear client-supplied CF-Connecting-IP to prevent spoofing; trust it
        # only when a verified Cloudflare ingress sits in front (configured via
        # the realip module with Cloudflare's ranges).
        proxy_set_header CF-Connecting-IP "";
        client_max_body_size ${toString clientMaxBodySizeMb}M;
      '';
    };
  };

  # Caddy: the site body. Caddy sets the X-Forwarded-* headers itself, so those
  # rows have no counterpart here.
  caddySite = ''
    encode zstd gzip

    reverse_proxy 127.0.0.1:${toString port}
  '';
}
