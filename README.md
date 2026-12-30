# aws-static-site

Terraform infrastructure for hosting a static website on AWS with HTTPS and custom domain support.

## Architecture

- **S3** - Private bucket for static content, with versioning so overwritten or deleted files can be recovered for 30 days
- **CloudFront** - CDN distribution with Origin Access Control (OAC), over IPv4 and IPv6
- **Access logs** - CloudFront logs in a CloudWatch log group, deleted after 90 days, with a read-only user for Grafana. They also still go to a private S3 bucket until the switch is confirmed
- **ACM** - TLS certificate with DNS validation
- **Route 53** - Hosted zone with A/AAAA alias records to CloudFront

## Prerequisites

- [Terraform](https://www.terraform.io/downloads) >= 1.11 (needed for S3 state locking)
- AWS CLI configured with appropriate credentials
- A registered domain (e.g., `rdconsult.ing`)

## Usage

```bash
cd terraform
terraform init
terraform plan -var="domain_name=rdconsult.ing" -var="site_name=rdconsult-ing"
terraform apply -var="domain_name=rdconsult.ing" -var="site_name=rdconsult-ing"
```

## Variables

| Name | Description | Type | Default |
|------|-------------|------|---------|
| `region` | AWS region | `string` | `us-east-1` |
| `site_name` | Name for the static site (used in resource naming) | `string` | `my-static-site` |
| `default_root_object` | Default root object for the site | `string` | `index.html` |
| `domain_name` | Custom domain name for the site | `string` | *required* |
| `noncurrent_version_days` | Days to keep overwritten or deleted site files | `number` | `30` |
| `log_retention_days` | Days to keep CloudFront access logs | `number` | `90` |

## Outputs

| Name | Description |
|------|-------------|
| `cloudfront_url` | CloudFront distribution URL |
| `cloudfront_distribution_id` | CloudFront distribution ID (for cache invalidation) |
| `s3_bucket_name` | S3 bucket name for uploading content |
| `site_url` | Site URL with custom domain |
| `nameservers` | Nameservers to configure at your domain registrar |
| `logs_bucket_name` | S3 bucket that receives the CloudFront access logs |
| `access_log_group_name` | CloudWatch log group that receives the CloudFront access logs |
| `grafana_user_name` | IAM user Grafana uses to query the access logs |

## Deploying Content

After `terraform apply`, upload your static files to the S3 bucket:

```bash
aws s3 sync ./dist s3://$(terraform output -raw s3_bucket_name)
```

Invalidate the CloudFront cache after updates:

```bash
aws cloudfront create-invalidation \
  --distribution-id $(terraform output -raw cloudfront_distribution_id) \
  --paths "/*"
```

The home page needs an `index.html` at the top level of the bucket. Without one, the site's root URL returns "Access Denied".

## Access Logs

CloudFront sends one JSON record per request to the `<site_name>-access-logs` log group in `us-east-1`. The records include visitor IP addresses, so keep the retention short. To search them, use Logs Insights in the CloudWatch console or the CloudFront dashboard in Grafana:

```
stats count(*) as Requests by `cs-uri-stem` as Page, `sc-status` as Status
| sort Requests desc
| limit 20
```

CloudWatch charges $0.50 per GB for storing new logs and $0.005 per GB for searching them, which is a few cents a month at this site's traffic.

The same logs also still go to the logs bucket. That delivery and the bucket will be removed once the log group is confirmed to work.

### Access for Grafana

The `<site_name>-grafana` IAM user can query this log group and nothing else. Its access key is not managed by Terraform, because the key would be stored in state and in the plan file CI uploads. This creates the key and stores it in the cluster without printing it:

```bash
aws iam create-access-key --user-name rdconsult-ing-grafana \
  --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text |
python3 -c 'import sys,json
i, s = sys.stdin.read().split()
print(json.dumps({"apiVersion": "v1", "kind": "Secret",
  "metadata": {"name": "grafana-cloudwatch", "namespace": "grafana"},
  "stringData": {"access-key-id": i, "secret-access-key": s}}))' |
ssh goonies kubectl create -f -
```

## DNS Configuration

After deploying, update your domain registrar's nameservers to the values from:

```bash
terraform output nameservers
```

## Provider Versions

The AWS provider is constrained in `terraform/provider.tf` and locked in `terraform/.terraform.lock.hcl`. Commit the lock file so every run uses the same version. To upgrade:

```bash
cd terraform
terraform init -upgrade
terraform providers lock -platform=linux_amd64 -platform=windows_amd64
```

## CI/CD

GitHub Actions workflows are provided:

- **tf-create.yml** - Plans on push/PR, applies on manual dispatch
- **tf-destroy.yml** - Manual destroy with confirmation
- **tfsec.yml** - Security scanning with tfsec
