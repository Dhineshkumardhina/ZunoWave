resource "digitalocean_vpc" "main" {
  name     = "zunowave-${var.environment}-vpc"
  region   = var.do_region
  ip_range = var.vpc_ip_range
}

resource "digitalocean_droplet" "api" {
  name       = "zunowave-${var.environment}-api-1"
  region     = var.do_region
  size       = var.api_droplet_size
  image      = "docker-20-04"
  vpc_uuid   = digitalocean_vpc.main.id
  ssh_keys   = var.ssh_key_fingerprints
  monitoring = true
  tags       = ["zunowave", var.environment, "api"]
}

resource "digitalocean_droplet" "worker" {
  name       = "zunowave-${var.environment}-worker-1"
  region     = var.do_region
  size       = var.worker_droplet_size
  image      = "docker-20-04"
  vpc_uuid   = digitalocean_vpc.main.id
  ssh_keys   = var.ssh_key_fingerprints
  monitoring = true
  tags       = ["zunowave", var.environment, "worker"]
}

resource "digitalocean_loadbalancer" "api" {
  name                   = "zunowave-${var.environment}-lb"
  region                 = var.do_region
  vpc_uuid               = digitalocean_vpc.main.id
  redirect_http_to_https = true
  droplet_ids            = [digitalocean_droplet.api.id]

  forwarding_rule {
    entry_port      = 443
    entry_protocol  = "https"
    target_port     = 3000
    target_protocol = "http"
    tls_passthrough = false
  }

  healthcheck {
    port     = 3000
    protocol = "http"
    path     = "/api/health"
  }
}

resource "digitalocean_firewall" "api" {
  name        = "zunowave-${var.environment}-api-fw"
  droplet_ids = [digitalocean_droplet.api.id]

  inbound_rule {
    protocol                  = "tcp"
    port_range                = "3000"
    source_load_balancer_uids = [digitalocean_loadbalancer.api.id]
  }

  inbound_rule {
    protocol         = "tcp"
    port_range       = "22"
    source_addresses = var.admin_cidr_blocks
  }

  outbound_rule {
    protocol              = "tcp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }

  outbound_rule {
    protocol              = "udp"
    port_range            = "53"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}

resource "digitalocean_firewall" "worker" {
  name        = "zunowave-${var.environment}-worker-fw"
  droplet_ids = [digitalocean_droplet.worker.id]

  # Workers expose zero public HTTP/API ports; only restricted admin SSH if needed.
  inbound_rule {
    protocol         = "tcp"
    port_range       = "22"
    source_addresses = var.admin_cidr_blocks
  }

  outbound_rule {
    protocol              = "tcp"
    port_range            = "443"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }

  outbound_rule {
    protocol              = "tcp"
    port_range            = "5432-25061"
    destination_addresses = [var.vpc_ip_range]
  }

  outbound_rule {
    protocol              = "udp"
    port_range            = "53"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}

resource "digitalocean_uptime_check" "api_health" {
  name    = "zunowave-${var.environment}-api-health"
  target  = "https://${var.environment == "production" ? "api" : "staging-api"}.${var.domain_name}/api/health"
  type    = "https"
  regions = ["sgp", "eu_west"]
}
