# 刘晓艳行动 —— Docker Web 版
#
# 这个项目本身已经是一个 Web 构建：docs/ 就是 GitHub Pages 的发布目录
# （README 里明确写了 "GitHub Pages 发布目录为 docs/"）。
#
# 所以「Docker 化」不需要在容器里跑 Godot / Electron，只要把 docs/ 用 nginx 发出去。
#
# 两个硬约束（踩过就别再改回去）：
#
# 1. 必须 HTTPS
#    Godot 的 Engine.getMissingFeatures() 强制要求 isSecureContext，
#    非 localhost 的纯 HTTP 访问下游戏直接拒绝启动。
#    → 本镜像自带 TLS，证书由宿主机 docker/gen-cert.sh 生成后只读挂载。
#
# 2. 绝对不能开 gzip
#    docs/data.*.data 与 docs/wasm.*.data 这两个文件「本身就是 gzip 字节流」。
#    docs/index.html 里的 WordAssetFetch 把它们当普通二进制下载，
#    再在浏览器端用 DecompressionStream('gzip') 解压。
#    nginx 若再压一次 / 加 Content-Encoding: gzip，浏览器端就会二次解压失败。
#    → nginx.conf 里显式 gzip off，且不给 .data/.wasm 加任何 Content-Encoding。
#
# 站点内容烘焙进镜像而不是 bind mount：
#   docs/ 里的文件属主是 admin:Users、权限 700，当前部署用户改不动。
#   放进镜像后由容器内的 root 统一 chmod，避免改动宿主机原始文件权限。

FROM nginx:stable-alpine

# 覆盖默认站点配置
RUN rm -f /etc/nginx/conf.d/default.conf \
    && rm -rf /usr/share/nginx/html/*

COPY docker/nginx.conf /etc/nginx/nginx.conf

# 站点内容。COPY 会保留原权限位（700），这里统一放开读权限，
# 让 nginx worker（nginx 用户）能读取。
COPY docs/ /usr/share/nginx/html/
RUN chmod -R a+rX /usr/share/nginx/html \
    && find /usr/share/nginx/html -type d -exec chmod 755 {} + \
    && chown -R nginx:nginx /usr/share/nginx/html

EXPOSE 8080 8443

# 健康检查走 HTTPS（自签证书，用 --no-check-certificate 跳过校验）。
# 8080 只是跳转，测它不能证明真的能玩。
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q --no-check-certificate -O /dev/null https://127.0.0.1:8443/index.html || exit 1

CMD ["nginx", "-g", "daemon off;"]
