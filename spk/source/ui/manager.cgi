#!/bin/sh
# Top-level browser navigation cannot set DSM's CSRF header. Only this
# data-free login bootstrap is public. All routed requests still use DSM auth.
if [ "${REQUEST_METHOD:-}" = GET ]; then
    case "${QUERY_STRING:-}" in
        ''|SynoToken=*)
            printf 'Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: SAMEORIGIN\r\n'
            printf "Content-Security-Policy: default-src 'self'; script-src 'self'; script-src-attr 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'\r\n\r\n"
            exec cat /var/packages/frpc/target/ui/session-v1/entry.html
            ;;
    esac
fi
# Some DSM versions also consult the helper's CGI query string. Mirror only
# URI-unreserved tokens internally -- never put session material in a URL.
case "${HTTP_X_SYNO_TOKEN:-}" in
    ''|*[!a-zA-Z0-9._~-]*) ;;
    *) QUERY_STRING="${QUERY_STRING:+${QUERY_STRING}&}SynoToken=${HTTP_X_SYNO_TOKEN}"; export QUERY_STRING ;;
esac
exec /var/packages/frpc/target/bin/frpc-manager -cgi

