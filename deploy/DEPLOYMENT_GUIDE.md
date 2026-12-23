# Sentinel Production Deployment & HTTPS Setup Guide

This guide provides step-by-step instructions for deploying Sentinel to a production Linux Virtual Private Server (VPS) with Nginx reverse proxying, Let's Encrypt SSL/TLS encryption, and a manually started deploy workflow in GitHub Actions.

---

## 1. Prerequisites & VPS Initial Setup

### 1.1 VPS Requirements
- **OS**: Ubuntu 22.04 LTS or Debian 12
- **Memory**: Minimum 2 GB RAM (4 GB recommended)
- **Ports Open**: 80 (HTTP), 443 (HTTPS), 22 (SSH)
- **Domain Name**: A valid domain or subdomain (e.g. `sentinel.yourdomain.com`) with DNS `A Record` pointing to your VPS public IPv4 address.

### 1.2 Install Docker & Docker Compose on VPS
Connect to your VPS via SSH and install Docker Engine:

```bash
# Update system packages
sudo apt update && sudo apt upgrade -y

# Install prerequisite packages
sudo apt install -y ca-certificates curl gnupg lsb-release certbot

# Install Docker
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh

# Verify Docker installation
docker --version
docker compose version
```

---

## 2. Environment & Project Setup on VPS

### 2.1 Clone Repository & Prepare Directory
Create the deployment directory `/opt/sentinel` on the VPS:

```bash
sudo mkdir -p /opt/sentinel
sudo chown -R $USER:$USER /opt/sentinel
git clone https://github.com/riyahref/Sentinel.git /opt/sentinel
cd /opt/sentinel
```

### 2.2 Configure Production Environment Variables
Create `.env.production` from the provided template:

```bash
cp .env.production.example .env.production
nano .env.production
```

Fill in your production secrets:
```env
NODE_ENV=production
PORT=3000
DATABASE_URL=postgres://postgres:SECURE_POSTGRES_PASSWORD_HERE@postgres:5432/sentinel
REDIS_URL=redis://redis:6379
JWT_SECRET=YOUR_SUPER_LONG_PRODUCTION_JWT_ACCESS_SECRET
JWT_REFRESH_SECRET=YOUR_SUPER_LONG_PRODUCTION_JWT_REFRESH_SECRET
NEXT_PUBLIC_API_URL=https://sentinel.yourdomain.com
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/YOUR/LIVE/SLACK_WEBHOOK_URL
```

---

## 3. HTTPS Setup with Let's Encrypt & Certbot

### 3.1 Initial Certificate Generation
Before requesting SSL certificates, start Nginx in HTTP mode to handle ACME challenge validation:

```bash
# Start Sentinel production containers
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Run Certbot to request a free SSL certificate for your domain:

```bash
sudo certbot certonly --webroot \
  -w /var/lib/docker/volumes/sentinel_certbot_www/_data \
  -d sentinel.yourdomain.com \
  --email your-email@domain.com \
  --agree-tos \
  --no-eff-email
```

### 3.2 Enable HTTPS in Nginx Configuration
Edit `deploy/nginx/nginx.conf` to replace `sentinel.yourdomain.com` with your actual domain and uncomment the SSL server block & HTTP redirect:

```nginx
server {
    listen 80;
    server_name sentinel.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name sentinel.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/sentinel.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sentinel.yourdomain.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location /v1/ {
        proxy_pass http://api_backend/v1/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /healthz {
        proxy_pass http://api_backend/healthz;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /socket.io/ {
        proxy_pass http://api_backend/socket.io/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400;
    }

    location / {
        proxy_pass http://dashboard_frontend/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Reload Nginx:
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec nginx nginx -s reload
```

### 3.3 Automated Certificate Renewal Setup
Add a cron job to renew Let's Encrypt certificates automatically before expiration:

```bash
# Open crontab editor
crontab -e
```

Add the following line to check and renew certificates daily at 3:00 AM:
```cron
0 3 * * * certbot renew --quiet && docker compose -f /opt/sentinel/docker-compose.yml -f /opt/sentinel/docker-compose.prod.yml exec nginx nginx -s reload
```

---

## 4. Automated CD Workflow via GitHub Actions

### 4.1 SSH Key Configuration
On your local machine or administrative workspace, generate a dedicated SSH keypair for deployment:

```bash
ssh-keygen -t ed25519 -C "sentinel-cd-deploy" -f ~/.ssh/sentinel_vps_deploy -N ""
```

Copy the public key to your VPS:
```bash
ssh-copy-id -i ~/.ssh/sentinel_vps_deploy.pub user@YOUR_VPS_IP
```

### 4.2 GitHub Secrets Setup
In your GitHub Repository (`riyahref/Sentinel`), go to **Settings > Secrets and variables > Actions** and create the following Repository Secrets:

| Secret Name | Value Description |
|---|---|
| `VPS_HOST` | Your VPS IPv4 address or domain (e.g. `192.0.2.1` or `sentinel.yourdomain.com`) |
| `VPS_USERNAME` | SSH login user on your VPS (e.g. `root` or `deploy`) |
| `VPS_SSH_KEY` | Contents of private SSH key (`~/.ssh/sentinel_vps_deploy`) |
| `VPS_PORT` | SSH port (default: `22`) |

Pushing to `main` does not deploy. Start a deploy by hand from the **Actions** tab (*CD Deploy to VPS* > *Run workflow*). Expect a few seconds of API downtime while containers restart.

---

## 5. End-to-End Live Alerting Verification

### 5.1 Verification Checklist
1. Access the live HTTPS dashboard: `https://sentinel.yourdomain.com`.
2. Register a monitored service (e.g. `Payment Microservice` pointing to `https://api.yourdomain.com/health`).
3. Set an alert rule (e.g. `Consecutive Failures >= 2`).
4. Stop or simulate an outage on the monitored service.
5. Observe the status change live on the dashboard over WebSockets (`UP` -> `DOWN`).
6. Confirm receipt of an automated incident notification in Slack via `@sentinel/notifier`.
