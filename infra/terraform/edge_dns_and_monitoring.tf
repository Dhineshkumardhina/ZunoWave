resource "cloudflare_pages_project" "frontend" {
  account_id        = var.cloudflare_account_id
  name              = "zunowave-${var.environment}"
  production_branch = var.environment == "production" ? "main" : "staging"
}

resource "cloudflare_record" "api" {
  zone_id = var.cloudflare_zone_id
  name    = var.environment == "production" ? "api" : "staging-api"
  type    = "A"
  content = digitalocean_loadbalancer.api.ip
  proxied = true
  ttl     = 1
}

resource "cloudflare_zone_settings_override" "security" {
  zone_id = var.cloudflare_zone_id
  settings {
    ssl                      = "strict"
    always_use_https         = "on"
    min_tls_version          = "1.2"
    tls_1_3                  = "on"
    automatic_https_rewrites = "on"
  }
}

resource "cloudflare_ruleset" "waf_rate_limit" {
  zone_id     = var.cloudflare_zone_id
  name        = "ZunoWave ${var.environment} API Rate Limits"
  description = "Protect Better Auth and webhook endpoints from abuse"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules {
    action      = "block"
    description = "Rate limit authentication endpoints"
    expression  = "(http.request.uri.path contains \"/api/auth/\")"
    enabled     = true
    ratelimit {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 60
      requests_per_period = 60
      mitigation_timeout  = 60
    }
  }
}
