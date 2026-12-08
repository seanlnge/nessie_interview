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
