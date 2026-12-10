#!/usr/bin/env python3
"""Compares tRPC procedures served by Node with their /api/v2 equivalents served by Go.

Both requests go through the Go server, with the same credentials, so they see the same session.
Usage: parity.py BASE_URL [--cookie-jar FILE] [--api-key KEY]
"""
import argparse
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request

# tRPC procedure -> Go path. Differences that are part of the contract are listed per pair.
PAIRS = [("user.get", "/api/v2/user")]


def fetch(opener, url, headers):
    req = urllib.request.Request(url, headers=headers)
    try:
        with opener.open(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("base")
    p.add_argument("--cookie-jar")
    p.add_argument("--api-key")
    args = p.parse_args()

    jar = http.cookiejar.MozillaCookieJar()
    if args.cookie_jar:
        jar.load(args.cookie_jar, ignore_discard=True, ignore_expires=True)
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    headers = {"x-api-key": args.api_key} if args.api_key else {}

    failed = False
    for procedure, path in PAIRS:
        node_status, node_body = fetch(opener, f"{args.base}/api/trpc/{procedure}", headers)
        go_status, go_body = fetch(opener, f"{args.base}{path}", headers)
        node_value = node_body.get("result", {}).get("data", {}).get("json") if node_status == 200 else None
        if isinstance(go_body, dict):
            go_body.pop("$schema", None)
        # Error bodies differ by design (tRPC error envelope vs RFC 9457 problem); only the status must match.
        same = node_status == go_status and (node_status != 200 or node_value == go_body)
        failed |= not same
        print(f"{'OK  ' if same else 'DIFF'} {procedure} (node {node_status}) vs {path} (go {go_status})")
        if not same:
            print("  node:", json.dumps(node_value, sort_keys=True))
            print("  go:  ", json.dumps(go_body, sort_keys=True))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
