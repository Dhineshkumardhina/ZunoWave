variable "environment" {
  type        = string
  description = "Deployment environment (staging or production)."
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be 'staging' or 'production'."
  }
}

variable "do_token" {
  type        = string
  sensitive   = true
  description = "DigitalOcean API token (injected via TF_VAR_do_token)."
}

variable "cloudflare_api_token" {
  type        = string
  sensitive   = true
  description = "Cloudflare API token (injected via TF_VAR_cloudflare_api_token)."
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account ID for R2 and Pages."
}

variable "cloudflare_zone_id" {
  type        = string
  description = "Cloudflare DNS zone ID for zunowave domain."
}

variable "domain_name" {
  type        = string
  description = "Root domain name (e.g., zunowave.app)."
}

variable "do_region" {
  type        = string
  default     = "blr1"
  description = "DigitalOcean region (blr1 = Bangalore for low India latency)."
}

variable "vpc_ip_range" {
  type        = string
  default     = "10.20.0.0/16"
}

variable "api_droplet_size" {
  type        = string
  default     = "s-2vcpu-4gb"
}

variable "worker_droplet_size" {
  type        = string
  default     = "c-4"
}

variable "pg_size" {
  type        = string
  default     = "db-s-1vcpu-2gb"
}

variable "pg_node_count" {
  type        = number
  default     = 1
}

variable "redis_size" {
  type        = string
  default     = "db-s-1vcpu-1gb"
}

variable "ssh_key_fingerprints" {
  type        = list(string)
  default     = []
  description = "Authorized operator SSH key fingerprints."
}

variable "admin_cidr_blocks" {
  type        = list(string)
  default     = ["127.0.0.1/32"]
  description = "Restricted CIDR blocks allowed for emergency SSH access."
}
