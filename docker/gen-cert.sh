#!/bin/bash
# 生成自签证书（SAN 覆盖 localhost / 127.0.0.1 / 内网 IP / 主机名）
#
# 为什么需要证书：Godot Web 导出要求 isSecureContext，
# 通过 http:// 访问非 localhost 地址时游戏会拒绝启动（见 Engine.getMissingFeatures）。
#
# 证书放在宿主机的 docker/certs/ 下，容器只读挂载，不进镜像层。

set -euo pipefail

CERT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/certs"
CERT="$CERT_DIR/server.crt"
KEY="$CERT_DIR/server.key"

# 收集 SAN
SAN="DNS:localhost,IP:127.0.0.1,IP:0.0.0.0"
HOSTNAME_S="$(hostname -s 2>/dev/null || echo '')"
HOSTNAME_F="$(hostname -f 2>/dev/null || echo '')"
[ -n "$HOSTNAME_S" ] && SAN="$SAN,DNS:$HOSTNAME_S"
[ -n "$HOSTNAME_F" ] && [ "$HOSTNAME_F" != "$HOSTNAME_S" ] && SAN="$SAN,DNS:$HOSTNAME_F"

# 所有本机 IPv4
IPS="$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 || true)"
for ip in $IPS; do
  SAN="$SAN,IP:$ip"
done

# 额外允许通过环境变量追加，例如 EXTRA_SAN="DNS:game.example.com"
if [ -n "${EXTRA_SAN:-}" ]; then
  SAN="$SAN,$EXTRA_SAN"
fi

mkdir -p "$CERT_DIR"

if [ -f "$CERT" ] && [ -f "$KEY" ]; then
  # 已有证书：如果 SAN 还覆盖当前 IP 就不重新生成
  if openssl x509 -in "$CERT" -noout -text 2>/dev/null | grep -q "$(hostname -s)"; then
    echo "cert exists and still valid, skipping regeneration: $CERT"
    exit 0
  fi
  echo "regenerating cert to cover current SANs..."
fi

cat > "$CERT_DIR/openssl.cnf" <<EOF
[req]
distinguished_name = req_dn
x509_extensions = v3_req
prompt = no

[req_dn]
CN = liuxiaoyan-action.local
O = liuxiaoyan-action

[v3_req]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = $SAN
EOF

openssl req -x509 -nodes -newkey rsa:2048 \
  -keyout "$KEY" \
  -out "$CERT" \
  -days 3650 \
  -config "$CERT_DIR/openssl.cnf" 2>/dev/null

chmod 644 "$CERT"
chmod 600 "$KEY"

echo "generated cert: $CERT"
echo "SAN: $SAN"
openssl x509 -in "$CERT" -noout -subject -dates -ext subjectAltName
