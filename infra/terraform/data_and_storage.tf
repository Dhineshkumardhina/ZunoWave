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

resource "digitalocean_database_cluster" "redis" {
  name                 = "zunowave-${var.environment}-redis"
  engine               = "redis"
  version              = "7"
  size                 = var.redis_size
  region               = var.do_region
  node_count           = 1
  eviction_policy      = "noeviction"
  private_network_uuid = digitalocean_vpc.main.id
}

resource "digitalocean_database_firewall" "redis" {
  cluster_id = digitalocean_database_cluster.redis.id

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
