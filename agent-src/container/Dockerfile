# Trusts the company root certificates in .devcontainer/certs/ (a TLS-inspecting proxy) before the
# Features install, so their downloads work. Written by `adw init` when certificates are configured.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
COPY certs/ /tmp/adw-certs/
# update-ca-certificates reads only single-certificate PEM *.crt files: split PEM bundles into one
# file per certificate and convert DER (*.cer, *.cert, *.crt) to PEM.
RUN set -eu; \
    dest=/usr/local/share/ca-certificates/adw; \
    mkdir -p "$dest"; \
    n=0; \
    for f in /tmp/adw-certs/*.crt /tmp/adw-certs/*.pem /tmp/adw-certs/*.cer /tmp/adw-certs/*.cert; do \
      [ -f "$f" ] || continue; \
      n=$((n + 1)); \
      if grep -q 'BEGIN CERTIFICATE' "$f"; then \
        awk -v d="$dest" -v n="$n" '/BEGIN CERTIFICATE/ { c++; out = sprintf("%s/cert-%d-%d.crt", d, n, c) } out { print > out } /END CERTIFICATE/ { out = "" }' "$f"; \
      else \
        openssl x509 -inform DER -in "$f" -out "$dest/cert-$n-1.crt"; \
      fi; \
    done; \
    rm -rf /tmp/adw-certs; \
    update-ca-certificates
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
    SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
    REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
