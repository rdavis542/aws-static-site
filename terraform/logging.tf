# CloudFront access logs in CloudWatch Logs, where Grafana reads them.
# Delivery sources for CloudFront must be created in us-east-1, which is the
# region this project's provider already uses.

resource "aws_cloudwatch_log_group" "access_logs" {
  name              = "${var.site_name}-access-logs"
  retention_in_days = var.log_retention_days # they contain visitor IP addresses

  tags = {
    Name = "${var.site_name}-access-logs"
  }
}

# AWS would create this policy by itself. Defining it here keeps it visible and
# makes sure it is removed together with the log group.
data "aws_iam_policy_document" "access_logs_delivery" {
  statement {
    sid       = "AWSLogDeliveryWrite"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.access_logs.arn}:log-stream:*"]

    principals {
      type        = "Service"
      identifiers = ["delivery.logs.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }

    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["arn:aws:logs:${var.region}:${data.aws_caller_identity.current.account_id}:*"]
    }
  }
}

resource "aws_cloudwatch_log_resource_policy" "access_logs" {
  resource_arn    = aws_cloudwatch_log_group.access_logs.arn
  policy_document = data.aws_iam_policy_document.access_logs_delivery.json
}

resource "aws_cloudwatch_log_delivery_source" "site" {
  name         = "${var.site_name}-access-logs"
  log_type     = "ACCESS_LOGS"
  resource_arn = aws_cloudfront_distribution.site.arn
}

resource "aws_cloudwatch_log_delivery_destination" "cloudwatch" {
  name          = "${var.site_name}-access-logs-cloudwatch"
  output_format = "json"

  delivery_destination_configuration {
    destination_resource_arn = aws_cloudwatch_log_group.access_logs.arn
  }
}

resource "aws_cloudwatch_log_delivery" "cloudwatch" {
  delivery_source_name     = aws_cloudwatch_log_delivery_source.site.name
  delivery_destination_arn = aws_cloudwatch_log_delivery_destination.cloudwatch.arn

  depends_on = [aws_cloudwatch_log_resource_policy.access_logs]
}

# --- Read access for Grafana ---

# Grafana runs outside AWS, so it can't use an instance or service role.
#
# The access key is created by hand and goes straight into a Kubernetes Secret
# (see README). Don't add an aws_iam_access_key here: the secret would end up in
# Terraform state and in the plan file CI uploads, and this repository is public.
resource "aws_iam_user" "grafana" {
  name = "${var.site_name}-grafana"

  tags = {
    Name = "${var.site_name}-grafana"
  }
}

data "aws_iam_policy_document" "grafana" {
  statement {
    sid     = "QueryAccessLogs"
    actions = ["logs:StartQuery", "logs:GetLogGroupFields", "logs:GetLogEvents"]
    resources = [
      aws_cloudwatch_log_group.access_logs.arn,
      "${aws_cloudwatch_log_group.access_logs.arn}:*",
    ]
  }

  statement {
    # Listing log group names and fetching the results of a started query can't
    # usefully be limited to one log group.
    sid       = "QueryPlumbing"
    actions   = ["logs:DescribeLogGroups", "logs:GetQueryResults", "logs:StopQuery"]
    resources = ["*"]
  }
}

resource "aws_iam_user_policy" "grafana" {
  name   = "query-access-logs"
  user   = aws_iam_user.grafana.name
  policy = data.aws_iam_policy_document.grafana.json
}
