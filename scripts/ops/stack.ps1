param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("up", "down", "migrate", "status", "reset")]
  [string]$Action,

  [switch]$FullApp,
  [switch]$ConfirmDestroy
)

$ErrorActionPreference = "Stop"
$profileArgs = if ($FullApp) { @("--profile", "app") } else { @() }

switch ($Action) {
  "up" {
    docker compose @profileArgs up -d --build
  }
  "down" {
    docker compose @profileArgs down
  }
  "migrate" {
    docker compose --profile app run --rm migrate
  }
  "status" {
    docker compose @profileArgs ps
  }
  "reset" {
    if (-not $ConfirmDestroy) {
      Write-Error "Destructive reset blocked. Re-run with -ConfirmDestroy to wipe PostgreSQL, Redis, MinIO, and media volumes."
      exit 1
    }
    $answer = Read-Host "Type 'DESTROY-ZUNOWAVE-LOCAL' to confirm wiping all local Docker volumes"
    if ($answer -ne "DESTROY-ZUNOWAVE-LOCAL") {
      Write-Host "Reset aborted."
      exit 1
    }
    docker compose --profile app down -v --remove-orphans
  }
}
