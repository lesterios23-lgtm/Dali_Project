#!/usr/bin/env bash
set -euo pipefail

echo "=== 1. Installing system packages (MySQL, Nginx, Node.js 22, PM2) ==="
sudo apt-get update -y
sudo apt-get install -y curl git nginx mysql-server

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v)" != v22* && "$(node -v)" != v20* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  sudo npm install -g pm2
fi

echo "=== 2. Starting & configuring MySQL database ==="
sudo systemctl enable --now mysql
sudo mysql -e "
CREATE DATABASE IF NOT EXISTS DaliResolve;
CREATE USER IF NOT EXISTS 'dali_user'@'localhost' IDENTIFIED BY 'DaliStrongPass2026!';
ALTER USER 'dali_user'@'localhost' IDENTIFIED BY 'DaliStrongPass2026!';
GRANT ALL PRIVILEGES ON DaliResolve.* TO 'dali_user'@'localhost';
FLUSH PRIVILEGES;
"

echo "=== 3. Installing project dependencies ==="
npm install

if [ ! -f .env ]; then
  echo "=== 4. Creating .env file ==="
  SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  cat <<EOF > .env
NODE_ENV=production
COOKIE_SECURE=false
PORT=3000
DB_HOST=localhost
DB_PORT=3306
DB_NAME=DaliResolve
DB_USER=dali_user
DB_PASSWORD=DaliStrongPass2026!
SESSION_SECRET=${SECRET}
DALI_INTEGRATION_ENABLED=true
DALICHECK_BASE_URL=http://52.63.107.32
DALICHECK_API_KEY=251bf374f2215ceed4c8965d9549eb559b78c5bee33928eed4b48f64ca4df523
RESOLVE_CHECK_API_KEY=251bf374f2215ceed4c8965d9549eb559b78c5bee33928eed4b48f64ca4df523
DALICHECK_API_TOKEN=251bf374f2215ceed4c8965d9549eb559b78c5bee33928eed4b48f64ca4df523
DALI_RESOLVE_API_TOKEN=251bf374f2215ceed4c8965d9549eb559b78c5bee33928eed4b48f64ca4df523
DALISTOCK_BASE_URL=http://16.178.169.233
STOCK_API_BASE_URL=http://16.178.169.233
STOCK_API_TOKEN=dstock_f2e51cf2-1ed0-491c-854b-b1397680691e.mar5mUPI2ITeHKPNpL6-ZFANHp0QK2YMCms8DrfY1g4
STOCK_BRANCH_CODE=BR-001
DALICHECK_TIMEOUT_MS=5000
DALI_CATEGORY_CODE_MAP={"Product quality":"PRODUCT_QUALITY","Staff service":"STAFF_SERVICE","Billing and payments":"BILLING_PAYMENT","Other":"OTHER"}
EOF
fi

mkdir -p uploads/avatars

echo "=== 5. Running database migration ==="
npm run migrate -- --yes

echo "=== 6. Starting DALIResolve with PM2 ==="
pm2 delete daliresolve >/dev/null 2>&1 || true
pm2 start index.js --name daliresolve
pm2 save

echo "=== 7. Configuring Nginx on Port 80 ==="
sudo tee /etc/nginx/sites-available/daliresolve > /dev/null <<'EOF'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 25M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
EOF

sudo rm -f /etc/nginx/sites-enabled/default
sudo ln -sf /etc/nginx/sites-available/daliresolve /etc/nginx/sites-enabled/daliresolve
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl restart nginx

echo ""
echo "=========================================================="
echo "DALIResolve is deployed and running!"
echo "Public Landing Page : http://3.27.174.134"
echo "Admin Sign In       : http://3.27.174.134/login"
echo ""
echo "Next step: create your Admin account by running:"
echo "  npm run create:manager"
echo "=========================================================="
