# Token check for the private pages. The function runs on every request; see
# viewer-request.js for which paths are public and which need a session.
#
# The token's hash is added to the store by hand (see the README), because a
# value set here would be readable in state and in the plan file CI uploads.
resource "aws_cloudfront_key_value_store" "access" {
  name    = "${var.site_name}-access"
  comment = "SHA-256 of the access token for the private pages"
}

resource "aws_cloudfront_function" "viewer_request" {
  name                         = "${var.site_name}-viewer-request"
  comment                      = "Serves public pages and requires a token for private ones"
  runtime                      = "cloudfront-js-2.0"
  publish                      = true
  code                         = file("${path.module}/viewer-request.js")
  key_value_store_associations = [aws_cloudfront_key_value_store.access.arn]
}
