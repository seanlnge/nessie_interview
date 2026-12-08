output "app_id" {
  value = aws_amplify_app.this.id
}

output "default_domain" {
  value = aws_amplify_app.this.default_domain
}

output "custom_url" {
  value = "https://${aws_amplify_domain_association.this.domain_name}"
}

output "branch_url" {
  value = "https://${aws_amplify_branch.main.branch_name}.${aws_amplify_app.this.default_domain}"
}

output "db_endpoint" {
  description = "host:port of the RDS instance."
  value       = aws_db_instance.this.endpoint
}

output "database_url" {
  description = "postgres:// connection string for the app and poller."
  value       = local.database_url
  sensitive   = true
}

output "poller_function_name" {
  value = aws_lambda_function.poller.function_name
}
