data "aws_caller_identity" "current" {}

locals {
  bucket_name = "${var.site_name}-${data.aws_caller_identity.current.account_id}"

  # Where CloudFront log delivery writes within the logs bucket. AWS adds
  # everything before the distribution ID itself.
  access_logs_prefix = "AWSLogs/${data.aws_caller_identity.current.account_id}/CloudFront/${aws_cloudfront_distribution.site.id}/"
}
