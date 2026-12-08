terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

# Credentials and region come from AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
# and AWS_DEFAULT_REGION (loaded from ../.env by tf.ps1).
provider "aws" {}

resource "aws_amplify_app" "this" {
  name         = var.app_name
  repository   = var.repository
  access_token = var.github_access_token
  platform     = "WEB_COMPUTE" # required for Next.js SSR

  # Monorepo layout: the Next.js app lives in var.app_root.
  build_spec = <<-YAML
    version: 1
    applications:
      - appRoot: ${var.app_root}
        frontend:
          phases:
            preBuild:
              commands:
                - nvm install 22
                - nvm use 22
                - npm ci
            build:
              commands:
                # Amplify SSR compute only sees runtime env vars that are
                # written into .env.production at build time.
                - echo "DATABASE_URL=$DATABASE_URL" >> .env.production
                - npm run build
          artifacts:
            baseDirectory: .next
            files:
              - '**/*'
          cache:
            paths:
              - .next/cache/**/*
              - node_modules/**/*
  YAML

  environment_variables = {
    AMPLIFY_MONOREPO_APP_ROOT = var.app_root
    DATABASE_URL              = local.database_url
  }
}

resource "aws_amplify_branch" "main" {
  app_id            = aws_amplify_app.this.id
  branch_name       = var.branch
  framework         = "Next.js - SSR"
  stage             = "PRODUCTION"
  enable_auto_build = true
}

# The shared demo zone lives in this account, so Amplify creates the DNS and
# certificate-validation records in it automatically.
data "aws_route53_zone" "demo" {
  name         = var.parent_domain
  private_zone = false
}

# The whole subdomain (e.g. seanl.demo.nessie.dev) is the association's domain,
# with an empty prefix, so it can't clash with other apps in the shared zone.
resource "aws_amplify_domain_association" "this" {
  app_id      = aws_amplify_app.this.id
  domain_name = "${var.subdomain}.${data.aws_route53_zone.demo.name}"

  certificate_settings {
    type = "AMPLIFY_MANAGED"
  }

  sub_domain {
    branch_name = aws_amplify_branch.main.branch_name
    prefix      = ""
  }

  wait_for_verification = true
}
