# aws-static-site

Terraform infrastructure for hosting a static website on AWS with HTTPS and custom domain support.

## Architecture

- **S3** - Private bucket for static content, with versioning so overwritten or deleted files can be recovered for 30 days
- **CloudFront** - CDN distribution with Origin Access Control (OAC), over IPv4 and IPv6
- **Access logs** - CloudFront logs in a CloudWatch log group, deleted after 90 days, with a read-only user for Grafana
- **Private pages** - a CloudFront Function that asks for an access token before serving anything under `transcripts/`
- **Security headers** - a CloudFront response headers policy: HTTPS only, no framing, and a content security policy. A page that loads scripts, fonts or data from a new site needs that site added in `cloudfront.tf`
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
| `access_log_group_name` | CloudWatch log group that receives the CloudFront access logs |
| `grafana_user_name` | IAM user Grafana uses to query the access logs |
| `access_store_arn` | Key value store that holds the hash of the private pages' access token |

## Site Content

The homepage, sign-in page, icon and slides are in `site/`. The slides are a copy with the speaker notes removed; remove them again when you replace the file. Terraform uploads them, so a change goes live with the next apply and needs no cache invalidation. To add a public file, put it in `site/`, list it in `terraform/content.tf`, and add its path to `PUBLIC` in `terraform/viewer-request.js`. A path that isn't listed there returns 404.

`transcripts/` is uploaded by [`aws-notes-pipeline`](https://github.com/rdavis542/aws-notes-pipeline).

## Private Pages

`terraform/viewer-request.js` runs on every request, before the cache. Anything under a `PRIVATE` path needs a session; without one, pages redirect to `/login.html` and other files return 401. A correct token sets a signed, HttpOnly cookie that lasts 7 days. `/logout` clears it. To protect another section, add its path to `PRIVATE`.

The key value store holds only the token's SHA-256. It isn't managed by Terraform, because it would be readable in state and in the plan file CI uploads. Treat it as a secret: it also signs the sessions. Until it is set, nobody can open the private pages.

The private pages use the same token as the notes admin API. Run this once after the first apply, and again whenever `admin_token` changes in `aws-notes-pipeline` (this also signs everyone out). It doesn't print the token:

```bash
(
  set -euo pipefail
  ARN=$(aws cloudfront describe-key-value-store --name rdconsult-ing-access --query KeyValueStore.ARN --output text)
  TOKEN=$(aws ssm get-parameter --region us-east-1 --name /notes-pipeline/admin-token --with-decryption --query Parameter.Value --output text)
  HASH=$(printf %s "$TOKEN" | sha256sum | cut -d' ' -f1)
  ETAG=$(aws cloudfront-keyvaluestore describe-key-value-store --kvs-arn "$ARN" --query ETag --output text)
  aws cloudfront-keyvaluestore put-key --kvs-arn "$ARN" --if-match "$ETAG" --key token_sha256 --value "$HASH"
)
```

Test the function with `node --test tests/*.test.mjs`.

## Access Logs

CloudFront sends one JSON record per request to the `<site_name>-access-logs` log group in `us-east-1`. The records include visitor IP addresses, so keep the retention short. To search them, use Logs Insights in the CloudWatch console or the CloudFront dashboard in Grafana:

```
stats count(*) as Requests by `cs-uri-stem` as Page, `sc-status` as Status
| sort Requests desc
| limit 20
```

CloudWatch charges $0.50 per GB for storing new logs and $0.005 per GB for searching them, which is a few cents a month at this site's traffic.

### Access for Grafana

The `<site_name>-grafana` IAM user can query this log group and nothing else. Its access key is not managed by Terraform, because the key would be stored in state and in the plan file CI uploads. This creates the key and stores it in the cluster without printing it. First check that `ssh <cluster-host> kubectl get ns grafana` works, because the key can't be shown again if the last step fails:

```bash
aws iam create-access-key --user-name rdconsult-ing-grafana \
  --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text |
python3 -c 'import sys,json
i, s = sys.stdin.read().split()
print(json.dumps({"apiVersion": "v1", "kind": "Secret",
  "metadata": {"name": "grafana-cloudwatch", "namespace": "grafana"},
  "stringData": {"access-key-id": i, "secret-access-key": s}}))' |
ssh <cluster-host> kubectl create -f -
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
