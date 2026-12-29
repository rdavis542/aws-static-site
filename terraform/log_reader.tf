# Read-only identity for the job on goonies that copies these access logs into
# Loki. It runs outside AWS, so it can't use an instance or service role.
#
# The access key is created by hand and goes straight into a Kubernetes Secret
# (see README). Don't add an aws_iam_access_key here: the secret would end up in
# Terraform state and in the plan file CI uploads, and this repository is public.
resource "aws_iam_user" "log_reader" {
  name = "${var.site_name}-log-reader"

  tags = {
    Name = "${var.site_name}-log-reader"
  }
}

data "aws_iam_policy_document" "log_reader" {
  statement {
    sid       = "ListAccessLogs"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.logs.arn]

    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["${local.access_logs_prefix}*"]
    }
  }

  statement {
    sid       = "ReadAccessLogs"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.logs.arn}/${local.access_logs_prefix}*"]
  }
}

resource "aws_iam_user_policy" "log_reader" {
  name   = "read-access-logs"
  user   = aws_iam_user.log_reader.name
  policy = data.aws_iam_policy_document.log_reader.json
}
