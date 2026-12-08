#!/usr/bin/env bash
# 把「郑雅馨行动」仓库推送到 GitHub。
# 需要先完成授权：Settings → Agents → Tools → GitHub（device-code OAuth）
# 本脚本不含任何 token；凭据由 OpenClaw 的 GitHub 凭据流程提供。
set -euo pipefail

REPO_DIR="/vol8/1000/docker/liuxiaoyan-action"
REPO_NAME="zxyuanbao/zhengyaxin-action"
BRANCH="main"

cd "$REPO_DIR"

echo "== 1/4 校验身份"
gh api user --jq '"登录账号: " + .login'

echo "== 2/4 校验 git 作者"
git config user.name
git config user.email

echo "== 3/4 创建仓库并推送"
if gh repo view "$REPO_NAME" >/dev/null 2>&1; then
  echo "仓库已存在，改为推送到已有仓库"
  gh repo set-default "$REPO_NAME" >/dev/null
  git remote set-url origin "https://github.com/$REPO_NAME.git"
else
  gh repo create "$REPO_NAME" --public --source=. --remote=origin --push
fi

echo "== 4/4 核对远端"
git remote -v
git push -u origin "$BRANCH" 2>&1 | tail -5 || true
gh repo view "$REPO_NAME" --json name,url,visibility,defaultBranchRef \
  --jq '"仓库: " + .name + " (" + .visibility + ")" + "\n地址: " + .url + "\n默认分支: " + (.defaultBranchRef.name // "-")'
