variable "region" {
  description = "AWS region"
  type        = string
  default     = "us-east-1"
}

variable "site_name" {
  description = "Name for the static site (used in resource naming)"
  type        = string
  default     = "my-static-site"
}

variable "default_root_object" {
  description = "Default root object for the site"
  type        = string
  default     = "index.html"
}

variable "domain_name" {
  description = "Custom domain name for the site (e.g. example.com)"
  type        = string
}

variable "noncurrent_version_days" {
  description = "Days to keep overwritten or deleted site files before S3 removes them"
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "Days to keep CloudFront access logs, which contain visitor IP addresses"
  type        = number
  default     = 90
}
