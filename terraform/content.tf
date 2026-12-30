# Public pages. Other projects upload their own files to the bucket, such as
# transcripts/ from aws-notes-pipeline.
locals {
  site_files = {
    "index.html"                     = "text/html; charset=utf-8"
    "login.html"                     = "text/html; charset=utf-8"
    "favicon.svg"                    = "image/svg+xml"
    "slides/aws-notes-pipeline.pptx" = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  }
}

resource "aws_s3_object" "site" {
  for_each = local.site_files

  bucket       = aws_s3_bucket.site.id
  key          = each.key
  source       = "${path.module}/../site/${each.key}"
  source_hash  = filemd5("${path.module}/../site/${each.key}")
  content_type = each.value

  # Browsers and CloudFront check for a newer file on every load, so a deploy
  # shows up without a cache invalidation.
  cache_control = "no-cache"
}
