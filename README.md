# Forgemill

**Infrastructure, forged to order.**

Self-hosted VM deployment and lifecycle management for VMware vCenter, ESXi, and Proxmox VE — one web UI, one REST API, one CLI.

[![Release](https://img.shields.io/github/v/release/blink-zero/forgemill?logo=github&label=release)](https://github.com/blink-zero/forgemill/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/blink-zero/forgemill/ci.yml?branch=main&logo=githubactions&logoColor=white&label=CI)](https://github.com/blink-zero/forgemill/actions/workflows/ci.yml)
[![Docker](https://img.shields.io/badge/ghcr.io-blink--zero%2Fforgemill-2496ED?logo=docker&logoColor=white)](https://github.com/blink-zero/forgemill/pkgs/container/forgemill)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

![Forgemill demo — dashboard, targets, discover & adopt, templates, Template Factory, deploy wizard with pre-flight, deployment receipt, VM inventory with search qualifiers, VM page (NICs, disks, resize, credentials, snapshots, actions), actions library with script check and AI draft, history, settings, notifications](docs/demo.gif)

Forgemill is a self-hosted platform that brings template building, VM deployment, lifecycle management, and post-deploy automation behind a single modern interface. Point it at your hypervisors, build golden templates from ISO with Packer, deploy VMs with cloud-init, adopt the VMs you already have, and run SSH-based actions against your fleet — all from the same app.

```bash
docker run -d --name forgemill -p 8080:8080 -v forgemill-data:/app/data \
  -e FORGEMILL_JWT_SECRET="$(openssl rand -hex 32)" \
  -e FORGEMILL_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e FORGEMILL_ADMIN_PASSWORD="change-me" \
  ghcr.io/blink-zero/forgemill:latest
```

Then open `http://localhost:8080`, add a target, sync its templates, deploy. Full options in [Quick start](#quick-start).

> **Talk to it from Claude:** [forgemill-mcp](https://github.com/blink-zero/forgemill-mcp) exposes the whole API as MCP tools — read-only by default, mutations behind one flag. See [MCP server](#mcp-server-claude--agents).

## Table of contents

- [Who it's for](#who-its-for)
- [Features at a glance](#features-at-a-glance)
- [Supported hypervisors](#supported-hypervisors)
- [Supported OS templates](#supported-os-templates-factory-builder)
- [Quick start](#quick-start)
- [Updating](#updating)
- [Configuration](#configuration)
- [Features](#features)
- [Built-in actions](#built-in-actions)
- [CLI tool](#cli-tool)
- [MCP server (Claude / agents)](#mcp-server-claude--agents)
- [API overview](#api-overview)
- [Architecture](#architecture)
- [Security](#security)
- [Project structure](#project-structure)
- [Contributing](#contributing)
- [License](#license)

---

## Who it's for

- **Homelab operators** who want more than the stock Proxmox/ESXi UI without the weight of vRealize/Morpheus.
- **Small platform teams** who need template building, bulk deploys, and repeatable provisioning across a few hypervisors.
- **Internal IT shops** who want a single web UI that their engineers (not just the vCenter admin) can use safely, with role-based access and an audit log.

If you already run full-blown cloud platforms or need multi-tenancy, Forgemill is not trying to be that.

## Features at a glance

- **Multi-hypervisor** — vCenter, standalone ESXi, Proxmox VE, behind a unified API; free / expired ESXi licenses detected and explained, evaluation countdowns with reminders
- **Template Factory** — ISO-to-template pipeline with Packer; versioning, scheduled rebuilds, update detection on ISO checksum change
- **One-click deploy** — cloud-init customisation, extra disks and NICs at deploy time, pre-flight validation before anything is created, bulk deploys, reusable blueprints, a receipt and timeline for every deployment
- **Discover & adopt** — see every VM on a target that Forgemill doesn't manage and take the ones you want under management without touching the hypervisor
- **Lifecycle in one place** — power, snapshots, resize, expand / add disk, add network adapter, console, per-VM SSH credentials, uptime / runtime tracking, a per-VM event log of what the hypervisor did or refused
- **Post-deploy actions** — 25 built-in actions plus your own bash scripts, run over SSH with streaming output, parameters, versioning with rollback, import / export, and a deterministic script check with one-click fixes
- **AI assistance, off by default** — review or draft an action with Anthropic, any OpenAI-compatible endpoint or Ollama; secrets redacted before anything is sent, drafts never runnable until published
- **In-app notifications** — bell + drawer for deploy / execution / build / template-update / AI-draft events
- **Auth that scales** — local accounts, LDAP / AD with group→role mapping, per-user API keys with scoped roles, JWT with revocation
- **Webhooks, audit log, diagnostics** — HMAC-signed webhooks for external systems, a comprehensive audit trail, and a Diagnostics page that collects what you'd otherwise grep the server log for
- **MCP server** — companion [forgemill-mcp](https://github.com/blink-zero/forgemill-mcp) lets Claude and other agents operate Forgemill safely
- **Runs as one container** — single Docker image, SQLite-backed, no external services required

## Supported hypervisors

| Hypervisor | Transport | Notes |
|------------|-----------|-------|
| **VMware vCenter** | govmomi (vSphere API) | Full VM lifecycle, folders, clusters, resource pools, native templates |
| **VMware ESXi (standalone)** | govmomi (direct host) | VM lifecycle, snapshots, resize. No folders / native templates without vCenter. A host on the **free vSphere Hypervisor license** or an **expired evaluation** is inventory-only (the license makes the vSphere API read-only for third-party clients): Forgemill marks it as such after the connection test, discover/adopt/sync still work, and deploys are refused in preflight with the reason. A host still inside its evaluation shows the days left and admins get reminders (in-app + webhook `target.evaluation_expiring` / `target.evaluation_expired`) at 14, 7 and 1 days and on expiry |
| **Proxmox VE** | Proxmox REST API | KVM/QEMU VMs, snapshots, cloning, templates, resize, add NIC, optional 802.1Q VLAN tag on deploy and on added NICs. Ticket or API-token auth |

Hypervisor capabilities are declared per provider and the UI adapts to them — e.g. folder placement and disk provisioning only appear for vSphere, VLAN tagging only for Proxmox, and the adapter models offered when adding a NIC come from the provider itself.

## Supported OS templates (Factory builder)

Built-in installer definitions generate the Packer HCL + installer config automatically. Additional distros can be added — see [docs/ADDING_OS_DEFINITIONS.md](./docs/ADDING_OS_DEFINITIONS.md).

| OS | Version | Arch | Installer |
|----|---------|------|-----------|
| **Ubuntu 24.04 LTS** | Noble Numbat | amd64 | cloud-init autoinstall |
| **Ubuntu 22.04 LTS** | Jammy Jellyfish | amd64 | cloud-init autoinstall |
| **Rocky Linux 9** | Blue Onyx | x86_64 | Kickstart |
| **Rocky Linux 8** | Green Obsidian | x86_64 | Kickstart |

Already-built templates from any hypervisor can be *imported* and deployed regardless of OS — the list above is specifically for the **Factory builder** (Packer-driven template creation). If you just want to deploy from an existing template you synced from vCenter/Proxmox, any guest OS works.

---

## Quick start

Three ways to run Forgemill, from simplest to most flexible.

### Option 1: Plain Docker run (simplest)

```bash
docker run -d \
  --name forgemill \
  -p 8080:8080 \
  -v forgemill-data:/app/data \
  -e FORGEMILL_JWT_SECRET="$(openssl rand -hex 32)" \
  -e FORGEMILL_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e FORGEMILL_ADMIN_PASSWORD="your-admin-password" \
  ghcr.io/blink-zero/forgemill:latest
```

Open `http://localhost:8080` and sign in with `admin` / your chosen password.

### Option 2: Pre-built image with Docker Compose (recommended)

```bash
mkdir forgemill && cd forgemill

# Pull the production compose file
curl -fsSL https://raw.githubusercontent.com/blink-zero/forgemill/main/docker-compose.prod.yml \
  -o docker-compose.prod.yml

# Create secret files (optional but recommended for production)
mkdir -p secrets
openssl rand -hex 32 > secrets/jwt_secret.txt
openssl rand -hex 32 > secrets/encryption_key.txt
echo "your-admin-password" > secrets/admin_password.txt

docker compose -f docker-compose.prod.yml up -d
```

### Option 3: Build from source (for developers)

```bash
git clone https://github.com/blink-zero/forgemill.git
cd forgemill

mkdir -p secrets
openssl rand -hex 32 > secrets/jwt_secret.txt
openssl rand -hex 32 > secrets/encryption_key.txt
echo "your-admin-password" > secrets/admin_password.txt

docker compose up -d --build
```

If no admin password was set, a random one is printed to the container logs:

```bash
docker logs forgemill 2>&1 | grep "Admin password"
```

---

## Updating

Data is preserved across updates. Migrations run automatically on startup.

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

For plain `docker run`, stop and remove the container, then run with the new image. The named volume (`forgemill-data`) preserves your database, secrets, and build artifacts.

---

## Configuration

All configuration is via environment variables. For sensitive values, Forgemill supports Docker secrets via `_FILE` variants.

| Variable | Default | Description |
|----------|---------|-------------|
| `FORGEMILL_LISTEN_ADDR` | `:8080` | HTTP server bind address |
| `FORGEMILL_DB_PATH` | `/app/data/forgemill.db` | SQLite database file path |
| `FORGEMILL_DATA_DIR` | `/app/data` | Data directory for builds and artifacts |
| `FORGEMILL_JWT_SECRET` | *(auto-generated)* | JWT signing key (32+ characters recommended) |
| `FORGEMILL_JWT_SECRET_FILE` | – | Path to file containing JWT secret |
| `FORGEMILL_JWT_EXPIRY` | `1h` | JWT token expiration (`30m`, `2h`, max 24h) |
| `FORGEMILL_ENCRYPTION_KEY` | *(auto-generated)* | AES encryption key for secrets at rest |
| `FORGEMILL_ENCRYPTION_KEY_FILE` | – | Path to file containing encryption key |
| `FORGEMILL_ADMIN_USER` | `admin` | Initial admin account username |
| `FORGEMILL_ADMIN_PASSWORD` | *(random)* | Initial admin account password |
| `FORGEMILL_ADMIN_PASSWORD_FILE` | – | Path to file containing admin password |
| `FORGEMILL_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `FORGEMILL_CORS_ORIGINS` | *(empty)* | Comma-separated allowed CORS origins |
| `FORGEMILL_TLS_CERT` | – | Path to TLS certificate for native HTTPS |
| `FORGEMILL_TLS_KEY` | – | Path to TLS private key |
| `FORGEMILL_TRUSTED_PROXIES` | – | Comma-separated reverse-proxy IPs or CIDRs. `X-Forwarded-For` / `X-Real-IP` are honoured **only** for requests arriving from these addresses |
| `FORGEMILL_ALLOW_PRIVATE_WEBHOOKS` | `false` | Allow webhook delivery to private/RFC1918 IPs |
| `FORGEMILL_CREDENTIAL_EXPORT` | `enabled` | Set to `disabled` to remove the admin-only bulk export of VM SSH logins (Settings → Credentials) entirely |
| `FORGEMILL_FRONTEND_PATH` | `./frontend/dist` | Path to built frontend assets |

### Docker secrets (optional)

For production deployments, use Docker secrets instead of environment variables. The `_FILE` variants read the value from a file:

```yaml
environment:
  FORGEMILL_JWT_SECRET_FILE: /run/secrets/jwt_secret
  FORGEMILL_ENCRYPTION_KEY_FILE: /run/secrets/encryption_key
  FORGEMILL_ADMIN_PASSWORD_FILE: /run/secrets/admin_password
secrets:
  jwt_secret:
    file: ./secrets/jwt_secret.txt
```

This prevents secrets from appearing in `docker inspect` output or process listings. Environment variables still work and take precedence if both are set.

---

## Features

### Multi-hypervisor support
- VMware vCenter / vSphere via govmomi
- Proxmox VE via REST API (ticket + API-token auth)
- VMware ESXi direct host management without vCenter

### VM deployment
- Template-based cloning with customization specs
- **Pre-flight check** — validates the VM name, name collisions, and that the chosen network / datastore / folder / cluster actually resolve on the target, *before* anything is created
- Real-time progress streaming over WebSocket
- Configurable CPU, memory, disk, network, datastore; thin / thick / eager-zero provisioning (vSphere); optional VLAN tag (Proxmox)
- **Extra disks and network adapters at deploy time** — up to eight of each, with a datastore per disk and a network / adapter model / VLAN per NIC, validated in pre-flight; the matching built-in actions (*Format and Mount New Disk*, *Configure New Network Interface*) finish the job inside the guest
- Resource pool, host and folder placement (vSphere)
- Cloud-init: hostname, SSH keys, password, user-data injection
- Platform-aware advanced options with smart defaults per hypervisor
- **Deployment manifest + timeline** — one receipt per deployment: inputs, outcome, who triggered it, where the credentials live, and the merged log / audit timeline
- **Nothing silent** — what the hypervisor did or refused lands in the deployment log; a deploy that created the VM but could not finish it (a failed post-clone resize, a power-on the host refused) is reported as failed *and keeps the VM tracked* so you can see and fix it rather than hunt for an orphan

### VM lifecycle management
- Power operations: start, stop, restart, suspend
- Snapshot management: create, revert, delete
- Live resource resizing: CPU, memory, disk expansion
- **Disks view and Add Disk** — every disk with its size, datastore, provisioning and backing; attach a new disk to a running VM (vSphere and Proxmox), with the datastore chosen explicitly and an unreachable one reported together with the usable ones
- **Network adapters view** — every NIC on the VM with its network/bridge, adapter model, MAC, VLAN tag and the guest-reported addresses (IPv4 and IPv6), not just one primary IP
- **Add a network adapter** to an existing VM — hot-add on vSphere and Proxmox (Proxmox with hot-plug disabled saves it for the next power cycle and says so), optional VLAN tag on Proxmox, network picked from the target's live inventory
- **Uptime and runtime tracking** — current-state duration, last power-off, cumulative lifetime runtime (frozen while suspended, never reset); searchable with `state:stopped`, `uptime>30d`, `age>14d`
- Web console access (noVNC / VMRC)
- **Per-VM event log** — provider warnings and attach results for power, resize, snapshot, disk and NIC operations, kept on the VM (`GET /api/vms/:id/events`) and surfaced on the Diagnostics page, so a refused hypervisor write is never only in the server log
- Managed VM inventory with live status tracking and orphan detection on sync; the guest OS is read from the hypervisor and a sync never downgrades it
- **Delete preview** — see exactly what a delete would do (hypervisor destroy vs. untrack, dependent snapshots / executions) before confirming
- **Discover & adopt** — see every VM on a target that Forgemill doesn't manage (live from the hypervisor, templates excluded) and take the ones you want under management without touching the hypervisor; ignore the rest so they stop counting. Adopted VMs are marked with their origin and get power, snapshots, disks, NICs, sync and destroy immediately
- **Manual VM address** — hypervisors only report a guest's address through the guest agent (QEMU guest agent, VMware Tools); an adopted VM without one shows as having no address and actions and credential checks can't reach it. The VM page says so, with the fix: install the agent and sync, or type the address in and Forgemill uses that instead (kept across syncs until cleared, adoption role, audited)
- **Per-VM SSH credentials** — set a login (password or private key) on any VM so actions can run on adopted VMs, or to rotate a deployed VM's password; stored AES-256 encrypted, a private key is never shown again. Actions run under sudo: Forgemill hands sudo the stored password when it asks (so a normal password user works without a sudoers edit), a key login can carry a separate sudo password, and credentials are tried on the VM before they're saved — the result says whether SSH or sudo is the problem. Adoption and credential changes are admin-only by default; Settings → Preferences can open them to operators
- Reveal deploy credentials (AES-256 at rest, decrypted only on reveal, syntax-highlighted for readability)

### Blueprints and bulk deployment
- Save deployment configurations as reusable blueprints
- Deploy many VMs in one operation with name-pattern expansion
- Per-VM network configuration overrides

### Post-deploy actions
- Reusable automation scripts that run over SSH on deployed VMs
- Parameterised actions (string / number / select / boolean / password)
- Real-time execution output streaming via WebSocket
- Execution history with redacted secrets in logs
- Merge actions into cloud-init user-data for zero-touch provisioning
- **Versioned** — every edit to a custom action keeps its history; roll back to any previous version
- **Import / export** — download custom actions as JSON, import them on another instance (bad entries fail individually, the rest still import); searchable tags
- **Script check** — a deterministic linter in the editor, no AI needed: destructive commands, missing `set -e`, `curl | sh`, interactive package installs, secrets in the script, undeclared parameters, distro assumptions. Findings with a mechanical fix can be selected and applied as a diff
- Syntax-coloured script display everywhere a script is shown (editor, previews, execution history)
- See [Built-in actions](#built-in-actions) below for what ships in the box

### In-app notifications
- Bell icon in the top bar with a per-user unread count
- Automatic events: deploy completed/failed, action execution completed/failed, template rebuild completed, template update available (admins), credentials exported (admins)
- Mark-one-read, mark-all-read, dismiss, deep-link to the relevant page
- Automatic 30-day retention for read notifications

### Template Factory (Packer integration)
- ISO-to-template pipeline: Forgemill generates Packer HCL + installer configs automatically
- Built-in OS definitions with an extensible framework (see [Supported OS templates](#supported-os-templates-factory-builder))
- Queued builds with real-time log streaming via WebSocket
- Template versioning with automatic supersedence
- Scheduled rebuilds: interval-based or triggered on ISO checksum change
- Lifecycle management with retention policies and automated cleanup

### Authentication and access control
- Local accounts with bcrypt password hashing
- LDAP / Active Directory with group-based role mapping
- Per-user API keys with optional expiration (`fm_*` prefix, bcrypt-hashed), and per-key **role override + scope** so a key can be issued with less privilege than its owner (e.g. an admin's read-only key for monitoring, or a user's deploy-only key for CI)
- Three-tier RBAC (viewer / user / admin) enforced in middleware on every endpoint
- JWT (HS256) with per-user token-version revocation
- User management: disable/enable, force-logout (revoke all sessions), inline display-name edit

### Webhooks
- Event-driven external notifications (deploy, build, template events)
- HMAC-SHA256 signed payloads for verification
- Private-IP filtering with configurable override
- Secrets encrypted at rest (AES-256-GCM)

### Dashboard
- **Estate map**: every VM drawn as a strand from the target that hosts it, through its OS (or template, or origin), to the VM itself — drawn in the app's own theme colours, ending in the VM's power state, with a moving streak on VMs that have an action running. Hover a node to trace everything connected to it; click for a card that links to the VM, the target or a deploy
- Instrument tiles with a breakdown under each number: VMs (running / stopped), deployments (today), targets (connected / inventory-only), templates (built by the Factory), actions ready to run
- One **Needs attention** list: unreachable targets, deployments that failed in the last 24 hours, evaluation licenses ending within two weeks, unmanaged VMs waiting to be adopted, inventory-only targets, deployments in progress — each a link to the page that fixes it
- Recent activity feed combining deployments and executions, target health, and auto-refresh

### Diagnostics
Settings → **Diagnostics** (admin) is one page for when things are already wrong: build and version, how many requests the rate limiter has refused, per-target connection and last-sync state, recent VM warnings, recent failed deployments and recent server errors. Each section degrades on its own, so a broken database list shows an error in its place rather than a blank page. The same snapshot is available as JSON at `GET /api/diagnostics` for bug reports.

---

### AI assistance (optional, off by default)

Settings → **AI** lets an admin connect a model — Anthropic, or any OpenAI-compatible endpoint (OpenAI, OpenRouter, vLLM, LM Studio, **Ollama** on your own network) — with your own key, stored encrypted and never shown again. With it on, the action editor gains two buttons:

- **Check with AI** — the deterministic linter (always available as *Check script*: destructive commands, missing `set -e`, `curl | sh`, interactive package installs, secrets in the script, undeclared parameters, distro assumptions) plus the model's review of the redacted script: a summary, findings with line numbers and the concrete fix, idempotency and distro judgement, and parameter suggestions you can add with one click.
- **Draft with AI** — describe what the action should do and get a complete action in Forgemill's conventions (`set -euo pipefail`, parameters as variables, idempotent, distro-aware), validated like a user submission and already checked. The result is **saved as a draft action**: listed under *Drafts*, badged *AI draft · not runnable*, deep-linked from the bell, and never executable — not by you, a deployment, a blueprint or the MCP — until you read it and click **Publish**. *Regenerate* overwrites the same draft; *Discard* deletes it.
- **Fix selected findings** — tick the findings you want fixed: the ones with a mechanical fix are edited deterministically, the rest go to the model, and the result is shown as a diff you apply or discard. Without AI, the deterministic fixes alone are still available.

Model-backed calls run as **background jobs**: the editor starts one (`POST /api/ai/jobs/review`, `/draft` or `/fix` → `202` with a job id) and polls `GET /api/ai/jobs/{id}` with short requests until it is done, so a large model taking a minute or two never holds an HTTP request open — no reverse-proxy timeout changes are needed, and a page refresh picks the job back up. The synchronous endpoints (`POST /api/ai/actions/review`, `/draft`) remain for scripts and the MCP; they are allowed up to five minutes end to end. The model list in Settings → AI comes from the provider itself, and *Test* uses the same request shape as a real review.

Ground rules, enforced in code: every call is a button you click; the model only reads and drafts — it never runs anything; passwords, tokens, private keys and URL credentials (optionally IPs and hostnames) are redacted before anything is sent and the count is shown; every call is audit-logged (provider, model, sizes — never content); private endpoints are refused unless you allow them. Design: `docs/design/ai-assist.md`.

## Built-in actions

Twenty-five actions ship with Forgemill. All are parameterised where useful and run over SSH with streaming output. Built-in actions cannot be modified directly — create a copy to customise.

| Action | Category | What it does |
|--------|----------|--------------|
| **Update System Packages** | packages | Detects the OS and runs apt / dnf / yum / zypper to apply the latest updates and security patches |
| **Install Docker** | packages | Installs Docker Engine via the official convenience script (Ubuntu, Debian, Rocky, CentOS, Fedora, SUSE) |
| **Install Docker Compose** | packages | Installs the Docker Compose plugin (Docker must already be installed) |
| **Update Docker Containers** | packages | Pulls newer images for every running container; Compose-managed ones are recreated via `docker compose pull` / `up -d` in their project directory, hand-started ones are pulled and reported (or recreated by a one-shot Watchtower run with `STANDALONE=recreate`); optional dry run and dangling-image prune |
| **Install Nginx** | packages | Installs and enables the Nginx web server |
| **Install PostgreSQL** | packages | Installs and enables PostgreSQL from the distro's repositories |
| **Install MariaDB** | packages | Installs and enables MariaDB (MySQL-compatible) from the distro's repositories |
| **Install Redis** | packages | Installs and enables Redis |
| **Install Node.js** | packages | Installs Node.js and npm via NodeSource for a chosen major version (parameter: `NODE_VERSION`) |
| **Set Timezone** | scripts | Sets the system timezone via `timedatectl` (parameter: `TIMEZONE`, defaults to UTC) |
| **Collect VM Info** | scripts | Prints a detailed system report (hostname, OS, hardware, network, disk usage, services) — useful for VM handoff |
| **Configure Log Forwarding** | scripts | Installs rsyslog and forwards to a remote syslog server (parameters: server, port, tcp/udp) |
| **Configure Swap File** | scripts | Creates and enables a swap file of a given size, persisted in fstab (parameter: `SWAP_SIZE_MB`) |
| **Expand Root Filesystem** | scripts | Grows the root partition and filesystem after a disk resize (no LVM) |
| **Format and Mount New Disk** | scripts | Partitions, formats and mounts a disk attached with *Add Disk*: auto-detects the single unused disk, refuses anything that already has partitions or a filesystem, persists the mount in fstab by UUID (parameters: device, filesystem, mount point, label) |
| **Configure New Network Interface** | scripts | Brings up an interface attached with *Add Network Adapter*, DHCP or static, via netplan (Ubuntu / Debian) or NetworkManager (Rocky / Alma); never touches the interface carrying the default route (parameters: interface, mode, address, gateway, DNS) |
| **Security Hardening** | security | Disables root SSH, disables password auth, installs and configures `ufw`/`firewalld` and `fail2ban` |
| **Enable Unattended Security Updates** | security | Configures automatic security patching (`unattended-upgrades` on Debian / Ubuntu, `dnf-automatic` on the RHEL family) |
| **User & Access Provisioning** | security | Creates a user with optional SSH key, sudo level, and extra group memberships |
| **Change VM Password** | security | Changes the password for a user on the VM via `chpasswd` (parameters: username, new password) |
| **Add SSH Authorized Key** | security | Appends an SSH public key to a user's `authorized_keys`, idempotent (dedup check) |
| **Network Connectivity Validation** | monitoring | Validates gateway, DNS, NTP, outbound HTTPS; shows network config with PASS/FAIL summary |
| **System Health Check** | monitoring | Checks disk usage, memory and load average against thresholds and reports PASS / WARN / FAIL |
| **Docker Container Status** | monitoring | Read-only report of what Docker is running: engine summary, every container with image / state / ports, unhealthy or restart-looping containers, Compose projects, a live CPU / memory snapshot and disk usage |
| **Deploy Monitoring Agent** | monitoring | Installs Prometheus `node_exporter` as a hardened systemd service (parameter: port) |

---

## CLI tool

The `forgemill-cli` companion binary provides terminal access to all major operations. Config file: `~/.forgemill.yaml`.

### Commands

```bash
# Login (password prompted securely)
forgemill-cli login --url https://forgemill.example.com --user admin

# Targets and templates
forgemill-cli targets list
forgemill-cli templates list
forgemill-cli templates list --target-id 1

# Deploy
forgemill-cli deploy --template 5 --name web-01 --cpu 4 --memory 8192
forgemill-cli deploy --blueprint 2 --name db-01
forgemill-cli status 42

# VM operations
forgemill-cli vms list
forgemill-cli vms power 15 start
forgemill-cli vms power 15 stop
forgemill-cli vms power 15 restart
forgemill-cli vms power 15 suspend

# Snapshots
forgemill-cli vms snapshot create 15 --name "pre-upgrade"
forgemill-cli vms snapshot list 15

# Delete a VM
forgemill-cli vms delete 15

# JSON output for scripting
forgemill-cli vms list --json
forgemill-cli templates list --json
```

### Global flags

| Flag | Description |
|------|-------------|
| `--config` | Config file path (default `~/.forgemill.yaml`) |
| `--url` | Server URL (overrides config) |
| `--api-key` | API key (overrides config) |
| `--json` | Output as formatted JSON |

---

## MCP server (Claude / agents)

[**forgemill-mcp**](https://github.com/blink-zero/forgemill-mcp) is a Model Context Protocol server that wraps this API, so Claude Desktop, Claude Code, or any MCP client can work with your Forgemill instance in natural language:

> "Which VMs on pve-01 have been running longer than 30 days?"
> "Preview a deploy of web-03 from ubuntu-24.04-cloudinit onto vcenter-lab, then do it."
> "Attach a second NIC on dvPG-Backend to api-01."
> "What's running on pve-01 that Forgemill isn't tracking? Adopt the two jenkins agents."

- **Read-only by default** — the mutating tools (deploy, power, snapshot, resize, add NIC, run actions, …) only register when `FORGEMILL_MCP_ALLOW_MUTATIONS=true`
- Authenticates with a Forgemill API key, so it inherits exactly the role and scope you issue the key with
- Every call still goes through Forgemill's RBAC and audit log

```bash
docker run -d -p 3030:3030 \
  -e FORGEMILL_URL=https://forgemill.example.com \
  -e FORGEMILL_API_KEY=fm_xxx \
  ghcr.io/blink-zero/forgemill-mcp:latest
```

Setup for each client, the full tool list, and example prompts are in the [forgemill-mcp README](https://github.com/blink-zero/forgemill-mcp#readme).

---

## API overview

Forgemill exposes a RESTful API at `/api`. All endpoints require authentication via JWT bearer token or API key. The tables below are an overview — the full surface is discoverable by the app itself.

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/login` | Authenticate and receive JWT |
| `POST` | `/api/auth/logout` | Invalidate current token |
| `GET` | `/api/auth/me` | Current user info |

### Targets (hypervisor connections)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/targets` | List all targets |
| `POST` | `/api/targets` | Create target (admin) |
| `POST` | `/api/targets/:id/test` | Test connection (admin) |
| `POST` | `/api/targets/:id/sync` | Sync templates from target (admin) |
| `GET` | `/api/targets/:id/resources` | List datastores, networks, folders, hosts |
| `GET` | `/api/targets/:id/delete-preview` | What deleting the target would affect |
| `GET` | `/api/targets/types` | Provider metadata: features, deploy fields, NIC adapter types |
| `GET` | `/api/targets/:id/discover` | VMs on the target Forgemill doesn't manage, live (`?include_ignored=true`) |
| `POST` | `/api/targets/:id/adopt` | Take VMs under management by ref: `{"vm_refs": [...]}` → adopted + skipped (adoption role) |
| `POST` / `DELETE` | `/api/targets/:id/ignore` | Hide / unhide VMs from discovery (adoption role) |
| `GET` | `/api/targets/:id/ignored` | VMs hidden from discovery |

### Templates

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/templates` | List templates |
| `GET` | `/api/templates/:id` | Template details |
| `GET` | `/api/templates/:id/history` | Template build lineage |

### Deployments

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/deploy` | Start a VM deployment |
| `POST` | `/api/deploy/preflight` | Validate a deploy request without creating anything |
| `GET` | `/api/deploy/:id` | Deployment status |
| `POST` | `/api/deploy/:id/cancel` | Cancel deployment |
| `POST` | `/api/deploy/bulk` | Start bulk deployment |
| `GET` | `/api/deployments/:id/manifest` | Single receipt: inputs, outcome, credentials pointer, undo options |
| `GET` | `/api/deployments/:id/timeline` | Logs + audit events merged chronologically |
| `WS` | `/api/ws/deploy/:id` | Live progress stream |

### Managed VMs

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/vms` | List managed VMs (`?origin=deployed` \| `adopted` \| `registered`) |
| `GET` | `/api/vms/:id` | VM details |
| `POST` | `/api/vms/:id/power/:action` | Power operations (admin) |
| `POST` | `/api/vms/:id/snapshots` | Create snapshot (admin) |
| `POST` | `/api/vms/:id/snapshots/:snapId/revert` | Revert to snapshot (admin) |
| `DELETE` | `/api/vms/:id/snapshots/:snapId` | Delete snapshot (admin) |
| `PUT` | `/api/vms/:id/resize` | Resize CPU/memory (admin) |
| `POST` | `/api/vms` | Register an existing VM by `{"vm_name", "vm_ref", "target_id"}` (admin) |
| `GET` | `/api/vms/:id/disks` | List disks (admin) |
| `POST` | `/api/vms/:id/disks` | Attach a new disk: `{"size_gb", "datastore"?, "provisioning"?}` (admin) |
| `PUT` | `/api/vms/:id/disks/:key/expand` | Expand a disk (admin) |
| `GET` | `/api/vms/:id/events` | The VM's recent operational events — provider warnings, attach results — newest first (`?limit=`) |
| `GET` | `/api/vms/:id/nics` | Network adapters with network, MAC, guest-reported addresses |
| `POST` | `/api/vms/:id/nics` | Attach an additional network adapter (admin; optional `vlan_tag` on Proxmox) |
| `GET` | `/api/vms/:id/console` | Console URL (admin) |
| `GET` | `/api/vms/:id/credentials` | The SSH login Forgemill uses for the VM: username, kind, source (admin; a private key is never returned) |
| `PUT` | `/api/vms/:id/address` | Set `{"address": "10.0.0.5"}` (IP or hostname; `""` clears) as the address Forgemill connects to when the hypervisor can't report one — no guest agent (adoption role) |
| `PUT` / `DELETE` | `/api/vms/:id/credentials` | Set `{"username", "password" \| "private_key", "sudo_password"?, "force"?}` or clear the VM's explicit login (adoption role). The login is tried on the VM first (SSH, then sudo) and refused with 422 + the check if actions couldn't run with it |
| `POST` | `/api/vms/:id/credentials/test` | Try credentials without storing them; tells SSH failures apart from sudo ones (adoption role) |
| `POST` | `/api/vms/:id/reset-host-key` | Reset SSH host-key fingerprint (admin) |
| `POST` | `/api/vms/:id/execute` | Run action on VM (admin) |
| `GET` | `/api/vms/:id/executions` | List executions for VM |
| `POST` | `/api/vms/:id/sync` | Sync single VM status |
| `POST` | `/api/vms/sync-all` | Sync all VM statuses (`?dry_run=true` previews orphans) |
| `DELETE` | `/api/vms/:id` | Delete / untrack VM (admin; `?dry_run=true` previews, `?force=true` untracks only) |

### Actions (post-deploy automation)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/actions` | List runnable actions (`?include_drafts=true` adds drafts) |
| `POST` | `/api/actions` | Create custom action (admin; `"status": "draft"` saves without publishing) |
| `POST` | `/api/actions/:id/publish` | Publish a draft — validated like a create; versioning starts here (admin) |
| `PUT` | `/api/actions/:id` | Update action — creates a new version (admin) |
| `DELETE` | `/api/actions/:id` | Delete action (admin) |
| `POST` | `/api/actions/import` | Bulk-import exported actions (admin) |
| `GET` | `/api/actions/:id/versions` | Version history |
| `POST` | `/api/actions/:id/rollback` | Roll back to a previous version (admin) |
| `GET` | `/api/deployments/:id/actions` | The actions a deployment ran, with their executions |
| `GET` | `/api/executions/:id` | Execution details |
| `POST` | `/api/executions/:id/cancel` | Cancel running execution (kills the remote job and its children) |
| `WS` | `/api/ws/execution/:id` | Live execution output stream |

### AI assistance (admin; model-backed calls need Settings → AI enabled)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/ai/status` | Whether assistance is enabled and configured (non-admins get exactly three fields) |
| `GET` | `/api/ai/models` | The configured provider's own model list |
| `POST` | `/api/ai/test` | Test the configured provider with a real review-shaped request |
| `POST` | `/api/ai/actions/lint` | Deterministic script check only — works with AI off |
| `POST` | `/api/ai/actions/autofix` | Apply the deterministic fixes for selected findings — works with AI off |
| `POST` | `/api/ai/actions/review`, `/draft` | Synchronous review / draft (up to five minutes) |
| `POST` | `/api/ai/jobs/review`, `/draft`, `/fix` | Start a background job → `202` + job id |
| `GET` | `/api/ai/jobs/:id` | Poll a job; a finished draft carries the saved draft action's id |

### Blueprints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/blueprints` | List blueprints |
| `POST` | `/api/blueprints` | Create blueprint |
| `POST` | `/api/blueprints/:id/deploy` | Deploy from blueprint |

### Template Factory

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/factory/os-definitions` | List available OS templates |
| `GET` | `/api/factory/prerequisites` | Whether Packer and its plugins are available to the server |
| `POST` | `/api/factory/builds` | Start a template build (admin) |
| `GET` | `/api/factory/builds/:id` | Build status |
| `GET` | `/api/factory/builds/:id/hcl` | The generated Packer HCL for a build |
| `WS` | `/api/ws/build/:id` | Live build log stream |
| `GET` | `/api/factory/schedules` | List build schedules |
| `GET` | `/api/factory/families` | Template families and their version lineage |
| `GET` | `/api/factory/updates` | Templates whose ISO has changed since they were built |
| `POST` | `/api/factory/updates/:id/rebuild` | Rebuild on ISO update (admin) |
| `POST` | `/api/templates/:id/cleanup` | Remove superseded versions per the retention policy (admin) |

### Users (admin)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/users` | List users |
| `POST` | `/api/users` | Create user |
| `PATCH` | `/api/users/:id` | Update profile (display name) |
| `PUT` | `/api/users/:id/password` | Change password |
| `PUT` | `/api/users/:id/role` | Change role |
| `PUT` | `/api/users/:id/active` | Enable / disable (also revokes sessions) |
| `POST` | `/api/users/:id/force-logout` | Invalidate all active sessions |
| `DELETE` | `/api/users/:id` | Delete user |

### Notifications (per-user)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/notifications` | List notifications (with `unread_only`, `limit`) |
| `GET` | `/api/notifications/unread-count` | Unread count — used for polling |
| `POST` | `/api/notifications/:id/read` | Mark read |
| `POST` | `/api/notifications/read-all` | Mark all read |
| `DELETE` | `/api/notifications/:id` | Dismiss |

### Webhooks, API keys, auth sources (admin)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/webhooks` | Create webhook |
| `POST` | `/api/webhooks/:id/test` | Send a signed test delivery |
| `POST` | `/api/api-keys` | Generate API key |
| `GET` | `/api/auth-sources` | List auth sources |
| `POST` | `/api/auth-sources` | Create auth source (LDAP/AD) |
| `POST` | `/api/auth-sources/:id/test` | Test connection |

### Dashboard & history

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/dashboard` | Dashboard statistics, attention items and activity |
| `GET` | `/api/history` | Deployment history |
| `GET` | `/api/audit-logs` | Audit log (admin) |
| `GET` | `/api/diagnostics` | Diagnostics snapshot: build, rate-limit refusals, targets, recent VM events, failed deployments, server errors (admin) |
| `GET` / `PUT` | `/api/preferences` | Instance preferences, e.g. which role may adopt VMs and set credentials (admin) |
| `GET` | `/api/version` | Application version info |

### Rate limits

- **Login**: 5 requests/minute per IP
- **API**: 5 requests/second sustained per IP, burst of 40 — enough to absorb a full page load; refusals carry a `Retry-After` header and the UI retries read requests automatically

---

## Architecture

```
+---------------------------------------------------------+
|                    Frontend (React)                     |
|          TypeScript • Vite • Tailwind CSS               |
|                     React Router                        |
+----------------------------+----------------------------+
                             | REST API + WebSocket
+----------------------------+----------------------------+
|                   Backend (Go 1.26)                     |
|  +----------+  +------------+  +---------------------+  |
|  |   chi    |  |  gorilla/  |  |  Template Factory   |  |
|  |  router  |  | websocket  |  |  (Packer engine)    |  |
|  +----+-----+  +-----+------+  +---------+-----------+  |
|       |               |                  |              |
|  +----+---------------+------------------+----------+   |
|  |                Service Layer                     |   |
|  |  deploy · vm · webhook · notification · factory · ai |  |
|  +-------------------------+------------------------+   |
|                            |                            |
|  +-------------------------+------------------------+   |
|  |        Provider Registry (plug-in model)         |   |
|  |    vSphere (govmomi) · Proxmox (REST) · ESXi     |   |
|  +--------------------------------------------------+   |
|                            |                            |
|  +-------------------------+------------------------+   |
|  |      SQLite (WAL mode, encrypted secrets)        |   |
|  +--------------------------------------------------+   |
+---------------------------------------------------------+
```

### Tech stack

| Layer | Technology |
|-------|-----------|
| Backend | Go 1.26, chi/v5 router, gorilla/websocket |
| Frontend | React 19, TypeScript 7, Vite 8, Tailwind CSS 4 |
| Database | SQLite with WAL mode (modernc.org/sqlite) |
| Auth | JWT (HS256), bcrypt, LDAP/AD, API keys |
| Encryption | AES-256-GCM with HKDF-SHA256 key derivation |
| Hypervisors | govmomi (vSphere/ESXi), REST (Proxmox) |
| Template builds | HashiCorp Packer with HCL generation |
| AI assistance (optional) | Anthropic Messages API, OpenAI-compatible chat completions (OpenAI, OpenRouter, vLLM, LM Studio, Ollama) |
| CLI | spf13/cobra |

---

## Security

Forgemill has been through multiple rounds of security review; all CRITICAL, HIGH, and MEDIUM findings have been remediated. The highlights:

- **Encryption at rest** — stored hypervisor passwords, webhook secrets, and LDAP bind passwords are encrypted with AES-256-GCM using HKDF-SHA256 derived keys
- **Parameterised SQL** — all queries use prepared statements; LIKE patterns are escaped
- **JWT with revocation** — HS256 tokens with issuer / audience validation and per-user token-version for immediate revocation on logout, force-logout, or disable
- **RBAC enforcement** — three-tier role system (viewer / user / admin) enforced at every API endpoint and WebSocket connection
- **Rate limiting** — token-bucket on login (5/min) and API (5/s, burst 40) per IP, with `Retry-After` on refusals
- **Security headers** — CSP, HSTS, X-Frame-Options, X-Content-Type-Options on all responses
- **Webhook safety** — HMAC-SHA256 signed payloads, private-IP filtering, redirect validation
- **Proxy headers only from trusted proxies** — `X-Forwarded-For` / `X-Real-IP` are honoured only for requests arriving from `FORGEMILL_TRUSTED_PROXIES`, so rate limits and audit entries cannot be spoofed from the outside
- **SSH host keys** — trust-on-first-use fingerprints for every VM Forgemill connects to (including Proxmox hosts), with an explicit reset when a VM is legitimately rebuilt
- **LDAP hardening** — unauthenticated-bind protection, generic error messages
- **Credential redaction** — sensitive values stripped from Packer build logs before storage; password-typed action parameters redacted in execution history
- **Credential export, gated** — an admin can export the fleet's SSH logins for 1Password (`.1pux`) or as CSV, but only from an interactive session (never an API key), after re-entering their own password (five failures lock the account out for 15 minutes), and only once the audit entry is on disk; every admin is notified and a `credentials.exported` webhook fires. Revealing a single VM's password on its page is audited the same way. `FORGEMILL_CREDENTIAL_EXPORT=disabled` removes the export routes
- **AI assistance guardrails** — off by default; the model only reads and drafts and never runs anything; passwords, tokens, private keys and URL credentials are redacted before a script leaves the server; every call is audit-logged without content; private endpoints refused unless allowed; drafts are not executable until a person publishes them
- **Input validation** — URL-path escaping for all provider API calls, 1 MB request-body size limit
- **Hardened container** — runs as unprivileged user (UID 1001), read-only filesystem, `no-new-privileges`, all capabilities dropped
- **Docker secrets** — production credentials can be mounted as files rather than env vars

---

## Project structure

```
cmd/
  forgemill/              # Server binary
  forgemill-cli/          # CLI companion tool
internal/
  ai/                     # Optional AI assistance: providers, redaction, linter, guarded client
  api/                    # HTTP handlers, middleware, WebSocket
  config/                 # Environment-based configuration
  crypto/                 # AES-256-GCM encryption utilities
  db/                     # SQLite database layer + migrations
  factory/                # Packer build engine + scheduler
  provider/               # Hypervisor provider registry (plug-in model)
    registry.go           # Self-registration framework
    proxmox/              # Proxmox VE provider
    vmware/               # vSphere + ESXi provider
  service/                # Business logic layer
frontend/
  e2e/                    # Screenshot regression harness + README demo recorder (Playwright)
  src/
    api/                  # Axios API client
    components/           # React UI components (Tailwind, shadcn-style)
    hooks/                # Auth, WebSocket hooks
    lib/                  # Shared helpers: status badges, lifecycle maths, line diffs
    pages/                # Page components
    types/                # TypeScript interfaces
docs/
  design/                 # Design notes for the larger features (lifecycle, AI assist, drafts)
  audit/                  # Code audits and how each finding was delivered
```

---

## Contributing

See [DEVELOPMENT.md](./DEVELOPMENT.md) for build instructions, project structure, and development workflow.

Contributions welcome:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Commit your changes (`git commit -m 'Add my feature'`)
4. Push to the branch (`git push origin feature/my-feature`)
5. Open a pull request

Ensure your code passes `go build ./...`, `go vet ./...`, `go test ./...` and `npm run build` (frontend) before submitting. Pull requests also run the screenshot regression harness in `frontend/e2e`, which pixel-diffs every page of the UI between the base branch and your change — a pure refactor must come back at 0 %, and an intended UI change is reviewed from the uploaded diff images.

---

## License

[MIT](./LICENSE) — 2025-2026 Forgemill Contributors
