# Aqueduct

**All roads lead to Rome.** A live workshop site for Global Hack Week, self-hosted on one
[Vultr](https://www.vultr.com) Cloud Compute VM, with open-source [Umami](https://umami.is)
analytics and a password-protected live dashboard at `/admin`.

Attendees open the site during the workshop, salute the legion, judge the deploy with a
thumbs up or down, and say where they're joining from. The host screen-shares `/admin` and
everyone watches the numbers move.

## How it's built

```
internet ──▶ nginx :80/:443 ──▶ app    Flask: pages, /api/login, /api/stats
                  │            └──▶ umami  only its tracker script + /api/send
                  │                   └──▶ db  PostgreSQL (Umami's storage)
                  └── serves /static directly
```

| Piece | What it does |
|---|---|
| **Vultr Cloud Compute** | One shared-CPU VM, 1 vCPU / 2 GB, Docker Marketplace image |
| **nginx** | The only public container. Rate limits, body-size limits, security headers, HTTPS |
| **Flask** (`app/`) | Serves both pages and exactly two APIs. Talks to Umami server-side |
| **Umami 3.5** | Counts page views and button clicks. No cookies; IPs aren't stored |
| **PostgreSQL 16** | Umami's database. Internal network only, data on a Docker volume |

### The two APIs

| Route | Purpose |
|---|---|
| `POST /api/login` | Checks the admin password and sets an httpOnly, SameSite=Strict session cookie. `DELETE` on the same route logs out |
| `GET /api/stats` | Live numbers for the dashboard. Needs the session cookie. Cached for 3 s, so any number of dashboard tabs costs one round of Umami queries |

The browser tracker also posts to `/forum/api/send`, which nginx passes to Umami. Every
other Umami route (its dashboard, its API, its login) returns 404 from outside.

### Abuse protection

- **Per-IP rate limits in nginx** (`nginx/nginx.conf`): pages 10/s, static files 40/s,
  analytics beacons 3/s, login 10/min, stats 2/s, each with a small burst. Excess requests get
  `429 Too Many Requests` and never reach Python or Node.
- **A global ceiling** of 300 beacons/s across all clients, so a crowd of IPs can't flood Umami.
- **30 connections per IP**, 8 KB max request body, 10 s header/body timeouts.
- **Admin lockout:** 5 wrong passwords from an IP locks login for that IP for 15 minutes.
  The lockout is per IP on purpose: your URL is on screen, and a global lockout would let anyone
  lock *you* out mid-demo.
- nginx overwrites `X-Forwarded-For`, so clients can't fake their IP to dodge limits.
- One vote per browser on the public page (localStorage). Good enough for a workshop, not a
  real election: someone who clears storage can vote again, within the rate limits.

Tested locally: 200 simulated visitors sending 800 beacons at once all succeeded in 2.3 s,
and a single IP spamming 100 beacons got 79 of them rejected with 429. The whole stack uses
about 300 MB of RAM.

## Deploy on Vultr

### 1. Create the server
1. In the Vultr console: **Deploy → Cloud Compute → Shared CPU**.
2. Pick the region closest to your audience.
3. **Marketplace Apps → Docker** (Ubuntu with Docker preinstalled).
4. Plan: 1 vCPU / 2 GB is plenty for 200 attendees.
5. Add your SSH key, then deploy.

### 2. Lock down the network
Create a **Firewall Group** and attach it to the instance:

| Port | Source |
|---|---|
| 22 (SSH) | Your IP only |
| 80 (HTTP) | Anywhere |
| 443 (HTTPS) | Anywhere |

### 3. Deploy
```bash
ssh root@YOUR_SERVER_IP
```

**Get the code.** If the repo is public, just `git clone https://github.com/OWNER/REPO.git`.
If it's private, give the server a read-only *deploy key*. Only the public half is ever shown:
```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/deploy_key
cat ~/.ssh/deploy_key.pub        # public key: safe to show. Never cat the file without .pub
```
Add that public key at GitHub → repo → **Settings → Deploy keys → Add deploy key** (leave
"Allow write access" off), then:
```bash
GIT_SSH_COMMAND='ssh -i ~/.ssh/deploy_key -o StrictHostKeyChecking=accept-new' \
  git clone git@github.com:OWNER/REPO.git
cd REPO
```

**Configure and start.** The script asks you to type the `/admin` password (hidden) and
generates every other secret itself. Nothing secret is printed:
```bash
./scripts/generate-env.sh
docker compose up -d --build
```

Don't run `cat .env`, `docker compose config` or `docker inspect` on a stream: they print secrets.

Open `http://YOUR_SERVER_IP`. On first boot the app logs in to Umami, replaces its default
`admin / umami` password with the random one in `.env`, and creates the website entry.
`docker compose logs app` shows when that's done.

### 4. Optional: HTTPS
Point a domain's A record at the server, then:
```bash
./scripts/enable-https.sh yourdomain.com you@example.com
```
This gets a Let's Encrypt certificate, switches nginx to HTTPS with an HTTP→HTTPS redirect,
and turns on secure cookies. Certificates last 90 days, which is longer than a workshop.

### 5. Clean up afterwards
**A stopped Vultr instance is still billed.** Destroy the instance (and the firewall group,
if you don't need it) when you're done.

## Run of show

1. Log in to `/admin` **before** you present, so the session cookie is already set.
2. Deploy live (steps 1 to 3 above).
3. Put the URL on screen and switch your screen share to `/admin`.
4. Watch "Citizens in the Forum" climb, then ask the room to vote and pick their province.
5. Switch to the Vultr console's instance graphs to show what the same traffic did to CPU and bandwidth.

## Configuration

All settings live in `.env` (see `.env.example`). Useful ones:

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_PASSWORD` | you type it | Password for `/admin` (set by `generate-env.sh`) |
| `STATS_WINDOW_HOURS` | `12` | How far back the dashboard totals look |
| `GITHUB_REPO_URL` | empty | Shows a "Read the source" link in the footer |
| `SITE_DOMAIN` | `localhost` | The domain recorded in Umami |

## Run it locally

```bash
./scripts/generate-env.sh
docker compose up -d --build
open http://localhost
```

On macOS, if Docker Desktop can't mount folders under `~/Documents`, move the project
somewhere like `~/code` or allow Docker access to that folder in System Settings.

## License

Code: MIT. The background images in `app/static/img/` are not covered by the MIT license;
confirm you have the rights to use them before publishing the repository.
