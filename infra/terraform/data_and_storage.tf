resource "digitalocean_database_cluster" "postgres" {
  name                 = "zunowave-${var.environment}-pg"
  engine               = "pg"
  version              = "16"
  size                 = var.pg_size
  region               = var.do_region
  node_count           = var.pg_node_count
  private_network_uuid = digitalocean_vpc.main.id
}

resource "digitalocean_database_db" "zunowave" {
  cluster_id = digitalocean_database_cluster.postgres.id
  name       = "zunowave_${var.environment}"
}

resource "digitalocean_database_user" "migrator" {
  cluster_id = digitalocean_database_cluster.postgres.id
  name       = "zunowave_migrator"
}

resource "digitalocean_database_firewall" "postgres" {
  cluster_id = digitalocean_database_cluster.postgres.id

  rule {
    type  = "droplet"
    value = digitalocean_droplet.api.id
  }

  rule {
    type  = "droplet"
    value = digitalocean_droplet.worker.id
  }
}

# DigitalOcean Managed Caching for Valkey (Redis-compatible for BullMQ)
resource "digitalocean_database_cluster" "valkey" {
  name                 = "zunowave-${var.environment}-valkey"
  engine               = "valkey"
  version              = "8"
  size                 = var.redis_size
  region               = var.do_region
  node_count           = 1
  eviction_policy      = "noeviction"
  private_network_uuid = digitalocean_vpc.main.id
}

resource "digitalocean_database_firewall" "valkey" {
  cluster_id = digitalocean_database_cluster.valkey.id

  rule {
    type  = "droplet"
    value = digitalocean_droplet.api.id
  }

  rule {
    type  = "droplet"
    value = digitalocean_droplet.worker.id
  }
}

resource "cloudflare_r2_bucket" "media" {
  account_id = var.cloudflare_account_id
  name       = "zunowave-media-${var.environment}"
  location   = "APAC"
}

resource "cloudflare_r2_bucket" "backup" {
  account_id = var.cloudflare_account_id
  name       = "zunowave-backup-${var.environment}"
  location   = "APAC"
}

# Note: cloudflare/cloudflare ~> 4.40 does not expose cloudflare_r2_bucket_lifecycle.
# Configure R2 lifecycle rules (abort incomplete multipart after 1d, expire tmp/ after 7d)
# and Bucket Lock retention policies on zunowave-backup-* via Cloudflare R2 API / wrangler after apply.
