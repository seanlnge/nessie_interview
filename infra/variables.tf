variable "app_name" {
  description = "Name of the Amplify app."
  type        = string
  default     = "nessie-interview"
}

variable "repository" {
  description = "HTTPS URL of the GitHub repo, e.g. https://github.com/<owner>/<repo>."
  type        = string
  default     = "https://github.com/seanlnge/nessie_interview"
}

variable "github_access_token" {
  description = "GitHub token Amplify uses to connect the repo and add its webhook. tf.ps1 sets it from `gh auth token`."
  type        = string
  sensitive   = true
}

variable "branch" {
  description = "Git branch to deploy."
  type        = string
  default     = "main"
}

variable "parent_domain" {
  description = "Existing public Route 53 hosted zone to put the app under."
  type        = string
  default     = "demo.nessie.dev"
}

variable "subdomain" {
  description = "Label under parent_domain; the app is served at <subdomain>.<parent_domain>."
  type        = string
  default     = "seanl"
}

variable "app_root" {
  description = "Folder inside the repo that holds the Next.js app."
  type        = string
  default     = "web"
}

variable "db_name" {
  description = "Name of the Postgres database."
  type        = string
  default     = "hn"
}

variable "db_username" {
  description = "Master username for the Postgres instance."
  type        = string
  default     = "hnadmin"
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allowed_cidrs" {
  description = "CIDR blocks allowed to reach Postgres on 5432. Open by default because Amplify SSR compute has no fixed egress IPs."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}
