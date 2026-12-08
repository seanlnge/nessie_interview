# Lambda that polls the HN API every minute and writes into Postgres.
# Runs outside a VPC so it can reach both HN and the public RDS endpoint
# without a NAT gateway. tf.ps1 builds ../poller/dist before plan/apply.

data "archive_file" "poller" {
  type        = "zip"
  source_file = "${path.module}/../poller/dist/index.mjs"
  output_path = "${path.module}/build/poller.zip"
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "poller" {
  name               = "${var.app_name}-poller"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "poller_logs" {
  role       = aws_iam_role.poller.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Embeddings for the "for you" feed (Cohere Embed English v3).
data "aws_iam_policy_document" "poller_bedrock" {
  statement {
    actions   = ["bedrock:InvokeModel"]
    resources = ["arn:aws:bedrock:us-west-2::foundation-model/cohere.embed-english-v3"]
  }
  # Third-party Bedrock models are sold through AWS Marketplace; the invoking role
  # must be able to see (and on first use, create) the account's subscription.
  statement {
    actions   = ["aws-marketplace:ViewSubscriptions", "aws-marketplace:Subscribe"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "poller_bedrock" {
  name   = "invoke-embedding-model"
  role   = aws_iam_role.poller.id
  policy = data.aws_iam_policy_document.poller_bedrock.json
}

resource "aws_cloudwatch_log_group" "poller" {
  name              = "/aws/lambda/${var.app_name}-poller"
  retention_in_days = 14
}

resource "aws_lambda_function" "poller" {
  function_name    = "${var.app_name}-poller"
  role             = aws_iam_role.poller.arn
  runtime          = "nodejs22.x"
  handler          = "index.handler"
  filename         = data.archive_file.poller.output_path
  source_code_hash = data.archive_file.poller.output_base64sha256
  timeout          = 60
  memory_size      = 512
  architectures    = ["arm64"]

  # One run at a time: a slow run never overlaps the next minute's.

  environment {
    variables = {
      DATABASE_URL = local.database_url
    }
  }

  depends_on = [
    aws_iam_role_policy_attachment.poller_logs,
    aws_iam_role_policy.poller_bedrock,
    aws_cloudwatch_log_group.poller,
  ]
}

# Scheduled invocations are async. Don't queue or retry missed/throttled runs:
# the next one is a minute away and does the same work.
resource "aws_lambda_function_event_invoke_config" "poller" {
  function_name                = aws_lambda_function.poller.function_name
  maximum_event_age_in_seconds = 60
  maximum_retry_attempts       = 0
}

# EventBridge Scheduler (rather than a CloudWatch Events rule): it is AWS's
# recommended scheduling service and lets us turn off its own retries
# explicitly, at the cost of one small IAM role.
data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "${var.app_name}-poller-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "scheduler_invoke" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.poller.arn]
  }
}

resource "aws_iam_role_policy" "scheduler_invoke" {
  name   = "invoke-poller"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler_invoke.json
}

resource "aws_scheduler_schedule" "poller" {
  name                = "${var.app_name}-poller"
  schedule_expression = "rate(1 minute)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.poller.arn
    role_arn = aws_iam_role.scheduler.arn

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 60
    }
  }
}
