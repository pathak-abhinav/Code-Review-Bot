# Deploy to one EC2 instance (free tier)

Runs the whole stack (Caddy, webhook, worker, Postgres, Redis) on a single
t3.micro with Docker Compose. Caddy terminates HTTPS with a free Let's Encrypt
certificate for a DuckDNS hostname.

```
GitHub ──HTTPS:443──▶ Caddy ──HTTP──▶ webhook:3000 ──▶ Redis queue ──▶ worker (Semgrep + LLM)
                                                         Postgres ◀──┘
```

## 0. Before you launch anything

- **Billing → Budgets:** create a monthly cost budget of **$1** with an email alert.
- Pick **one region** and do everything in it.
- Check **Billing → Free Tier** to see which instance types your account's free plan covers.

## 1. AWS resources (console)

| Resource | Settings |
|---|---|
| Key pair | ED25519, `.pem`. Locally: `chmod 400 ~/.ssh/review-bot.pem` |
| Security group | Inbound: **22 from My IP**, **80** and **443 from 0.0.0.0/0**. Nothing else (never 3000, 5432, 6379) |
| Instance | Ubuntu Server 24.04 LTS, **t3.micro**, 30 GB **gp3**, the key pair and SG above |
| Elastic IP | Allocate one, associate it with the instance |
| DuckDNS | Create `<sub>.duckdns.org`, set its IP to the Elastic IP |

Check DNS before going further (Caddy needs it to get a certificate):

```bash
dig +short <sub>.duckdns.org   # must print the Elastic IP
```

## 2. Prepare the server

```bash
ssh -i ~/.ssh/review-bot.pem ubuntu@<sub>.duckdns.org
```

**Swap (2 GB).** 1 GB of RAM isn't enough for the image build or a busy review without it:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -m   # Swap: 2047
```

**Docker Engine + Compose plugin** (official apt repo):

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu
exit   # log out and back in so the docker group applies
```

## 3. Code and configuration

```bash
git clone https://github.com/pathak-abhinav/Code-Review-Bot.git
cd Code-Review-Bot
```

(A private repo needs a read-only deploy key or a fine-grained token.)

**`.env`**: copy your working local `.env` up, then edit it on the server.
Never paste secrets into a chat or commit them.

```bash
# on your laptop
scp -i ~/.ssh/review-bot.pem .env ubuntu@<sub>.duckdns.org:~/Code-Review-Bot/.env
# on the server
chmod 600 .env && nano .env
```

Set or change these on the server:

```env
DOMAIN=<sub>.duckdns.org
POSTGRES_PASSWORD=<output of: openssl rand -hex 24>

# 1 GB box limits
WORKER_CONCURRENCY=1
LLM_CHUNK_CONCURRENCY=2
SEMGREP_JOBS=1
SEMGREP_MAX_MEMORY_MB=300

# DATABASE_URL, REDIS_URL and SEMGREP_PATH from your laptop are harmless:
# compose overrides them for the containers.
```

Do **not** copy `docker-compose.override.yml` to the server.
Compose names things after the folder, so containers are `code-review-bot-<service>-1`.

## 4. Start

```bash
docker compose up -d --build   # first build is slow on 1 GB (pip + npm); swap carries it
docker compose ps              # all services Up, healthy where defined
docker compose logs caddy | grep -i certificate   # "certificate obtained successfully"
```

If the build gets killed for memory: build on your laptop, then
`docker save code-review-bot-worker | ssh ... docker load`, or retry after checking `free -m`.

## 5. Point GitHub at it

GitHub App settings → **Webhook URL** → `https://<sub>.duckdns.org/api/github/webhooks`.
Stop the local `smee-client`.

## 6. Verify

- `curl https://<sub>.duckdns.org/healthz` → `{"status":"ok"}` (no `-k`, so the cert is real)
- GitHub App → Advanced → **Recent Deliveries**: `pull_request` deliveries return 200
- Open a PR on a test repo: a review appears. Push again: repeated findings are skipped.
- During a review: `docker stats` and `free -m` show no OOM kills
  (`docker inspect code-review-bot-worker-1 --format '{{.State.OOMKilled}}'` → `false`)
- `sudo reboot`, wait, and the stack comes back on its own

## Day-to-day

```bash
docker compose logs -f worker              # follow reviews
git pull && docker compose up -d --build   # deploy a new version
docker compose down                        # stop (keeps data volumes)
```

## Pause and teardown (stay at $0)

- **Pause:** stop the instance. The Elastic IP is free only while attached to a
  running instance, so release it too if you pause for long.
- **Teardown:** terminate the instance, **release the Elastic IP**, delete any
  leftover EBS volumes and snapshots, delete the DuckDNS record. Check Billing a day later.
