#!/bin/sh
# Load UPSTREAM_URL, DESK_SYNC_URL and DESK_POOL_KEY from the local scheduler's protected environment.
set -eu
umask 077
: "${UPSTREAM_URL:?upstream subscription URL is required}"
: "${DESK_SYNC_URL:?Desk pool sync endpoint is required}"
: "${DESK_POOL_KEY:?pool sync key is required}"
case "$UPSTREAM_URL" in https://*) ;; *) exit 2;; esac
case "$DESK_SYNC_URL" in https://blog.52052009.xyz/desk/sub/*/sync) ;; *) exit 2;; esac
case "$DESK_POOL_KEY" in *[!A-Za-z0-9_-]*|'') exit 2;; esac

tmp=$(mktemp -d)
trap 'rm -f "$tmp/headers" "$tmp/subscription"; rmdir "$tmp"' EXIT
quote_config() {
    printf '%s' "$1" | tr -d '\r\n' | sed 's/["\\]/\\&/g'
}
fetch_pool() {
    printf 'url = "%s"\n' "$(quote_config "$UPSTREAM_URL")" |
        curl -q -K - -fsSL --noproxy '*' --max-redirs 4 --max-time 30 --proto '=https' --proto-redir '=https' \
            -A "$1" -D "$tmp/headers" -o "$tmp/subscription"
}

fetch_pool 'clash-verge/v2.4.5' || fetch_pool 'Clash.Meta'
userinfo=$(awk '
    /^HTTP\// { value = "" }
    tolower($0) ~ /^subscription-userinfo[[:space:]]*:/ {
        sub(/^[^:]*:[[:space:]]*/, ""); sub(/\r$/, ""); value = $0
    }
    END { print value }
' "$tmp/headers")
{
    printf 'url = "%s"\n' "$(quote_config "$DESK_SYNC_URL")"
    printf 'header = "X-Pool-Sync-Key: %s"\n' "$DESK_POOL_KEY"
    printf 'header = "Subscription-Userinfo: %s"\n' "$(quote_config "$userinfo")"
} | curl -q -K - -fsS --max-time 30 --proto '=https' -H 'Content-Type: text/plain' \
    --data-binary "@$tmp/subscription" -o /dev/null
printf '%s\n' 'Desk pool synchronized.'
