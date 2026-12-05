#!/usr/bin/env bash
# pcb-auto installer for macOS / Linux (behaviour mirrors install/install.ps1)
#
#   bash install/install.sh                     install into ~/.pcb-auto
#   bash install/install.sh --check             verify only; writes nothing
#   bash install/install.sh --from dist         install from a local release dir or .tgz
#   bash install/install.sh --add-to-path       append the install dir to your shell rc (printed)
#   bash install/install.sh --install-dir DIR   install elsewhere
#   bash install/install.sh --version 1.3.0     pin a release tag (v1.3.0 works too)
#
# Order of operations, and why: fetch SHA256SUMS.txt -> hash the asset and compare ->
# only then extract / replace. A checksum or version mismatch exits 1 and touches
# NOTHING that is already installed.
#
# Exit codes: 0 installed / 1 integrity or version mismatch / 2 environment or usage.
# Env vars: PCB_AUTO_INSTALL_DIR, PCB_AUTO_PRESERVE=1, PCB_AUTO_ADD_TO_PATH=1,
#           PCB_AUTO_VERSION, PCB_AUTO_GITHUB_PROXY (mirror prefix; "{url}" supported),
#           PCB_AUTO_NODE, GITHUB_TOKEN or GH_TOKEN (GitHub API fallback only).
#
# Honest boundary: this installer proves the package runs here. It does NOT make
# `build` work. `build` needs Windows + PowerShell 7 + LCEDA Pro 4.1.111
# (lceda-pro.exe --owner); on macOS/Linux only idea-to-design, fabcheck, census and
# verify can run, and census/verify still need Python 3.
set -euo pipefail

REPO="XinwangTao/pcb-auto"
CHECK=0
ADD_TO_PATH=0
INSTALL_DIR_ARG="${PCB_AUTO_INSTALL_DIR:-}"
FROM_ARG=""
VERSION_ARG="${PCB_AUTO_VERSION:-}"
PRESERVE="${PCB_AUTO_PRESERVE:-0}"
GITHUB_PROXY="${PCB_AUTO_GITHUB_PROXY:-}"
TMP_ROOT=""
STAGE_DIR=""

log()  { printf '\033[36m[pcb-auto]\033[0m %s\n' "$*"; }
ok()   { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
warn() { printf '  \033[33m!!\033[0m   %s\n' "$*"; }
detail() { printf '       %s\n' "$*"; }
die() { # die <exit code> <message...>
  local code="$1"; shift
  printf '\n\033[31m[pcb-auto] FAILED:\033[0m %s\n' "$*" >&2
  cleanup
  exit "$code"
}
cleanup() {
  if [ -n "$TMP_ROOT" ] && [ -d "$TMP_ROOT" ]; then rm -rf "$TMP_ROOT"; fi
  if [ -n "$STAGE_DIR" ] && [ -d "$STAGE_DIR" ]; then rm -rf "$STAGE_DIR"; fi
}
trap cleanup EXIT

has_curl() { command -v curl >/dev/null 2>&1; }
need_value() { [ "$#" -ge 2 ] || die 2 "option $1 needs a value"; }

# ---------------------------------------------------------------- arguments
while [ "$#" -gt 0 ]; do
  case "$1" in
    --check) CHECK=1 ;;
    --add-to-path) ADD_TO_PATH=1 ;;
    --install-dir) need_value "$@"; INSTALL_DIR_ARG="$2"; shift ;;
    --install-dir=*) INSTALL_DIR_ARG="${1#*=}" ;;
    --from) need_value "$@"; FROM_ARG="$2"; shift ;;
    --from=*) FROM_ARG="${1#*=}" ;;
    --version) need_value "$@"; VERSION_ARG="$2"; shift ;;
    --version=*) VERSION_ARG="${1#*=}" ;;
    -h|--help)
      sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) die 2 "unknown option: $1 (try --help)" ;;
  esac
  shift
done
if [ "${PCB_AUTO_ADD_TO_PATH:-0}" = "1" ]; then ADD_TO_PATH=1; fi

# ---------------------------------------------------------------- platform
UNAME_S="$(uname -s)"
IS_MSYS=0
case "$UNAME_S" in
  Linux) ;;
  Darwin) ;;
  MINGW*|MSYS*|CYGWIN*) IS_MSYS=1 ;;
  *) die 2 "unsupported OS: $UNAME_S. Native Windows: run install.ps1 in PowerShell." ;;
esac
if ! has_curl; then die 2 "curl is required (macOS and most Linux images ship it)"; fi

# ---------------------------------------------------------------- sha256 tool
if command -v sha256sum >/dev/null 2>&1; then
  sha256_of() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
  sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  die 2 "need sha256sum or shasum to verify this release"
fi

# ---------------------------------------------------------------- paths
abs_path() { # abs_path <path> -> absolute, no symlink games for files that exist
  local p="$1"
  case "$p" in
    /*) ;;
    *) p="$PWD/$p" ;;
  esac
  if [ -d "$p" ]; then (cd "$p" && pwd -P); else printf '%s/%s\n' "$(cd "$(dirname "$p")" && pwd -P)" "$(basename "$p")"; fi
}
if [ -z "$INSTALL_DIR_ARG" ] && [ -z "${HOME:-}" ]; then die 2 "HOME is not set; pass --install-dir <abs path>"; fi
INSTALL_DIR="${INSTALL_DIR_ARG:-$HOME/.pcb-auto}"
case "$INSTALL_DIR" in /*) ;; *) die 2 "--install-dir must be an absolute path: $INSTALL_DIR" ;; esac
INSTALL_DIR="${INSTALL_DIR%/}"

REQUESTED_VERSION=""
if [ -n "$VERSION_ARG" ]; then
  REQUESTED_VERSION="${VERSION_ARG#v}"
  case "$REQUESTED_VERSION" in
    [0-9]*.[0-9]*.[0-9]*) ;;
    *) die 2 "invalid --version '$VERSION_ARG' (expected e.g. 1.3.0 or v1.3.0)" ;;
  esac
fi

MODE="install"
if [ "$CHECK" = "1" ]; then MODE="check"; fi
log "pcb-auto installer ($([ "$MODE" = check ] && echo 'check mode: nothing will be written' || echo 'install mode'))"
detail "target install dir: $INSTALL_DIR"
detail "preserve mode: $([ "$PRESERVE" = "1" ] && echo 'ON (existing files are kept)' || echo 'off (replaced)')"

# ---------------------------------------------------------------- resolve source
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/pcb-auto-install.XXXXXX")"
ASSET_PATH=""
SUMS_PATH=""
SOURCE_KIND=""
DOWNLOAD_BASE=""
ASSET_NAME=""
ASSET_VERSION=""
SUMS_VERSION=""

lookup_sum() { # lookup_sum <name> -> 64-hex or empty
  awk -v n="$1" 'NF>=2 { f=$2; sub(/^\*/,"",f); if (f==n) print $1 }' "$SUMS_PATH"
}

if [ -n "$FROM_ARG" ]; then
  [ -e "$FROM_ARG" ] || die 2 "--from path does not exist: $FROM_ARG"
  FROM_ABS="$(abs_path "$FROM_ARG")"
  if [ -d "$FROM_ABS" ]; then
    SUMS_PATH="$FROM_ABS/SHA256SUMS.txt"
    [ -f "$SUMS_PATH" ] || die 1 "SHA256SUMS.txt not found in $FROM_ABS. Refusing to install unverified files."
    SOURCE_KIND="$FROM_ABS"
  elif [ -f "$FROM_ABS" ]; then
    ASSET_PATH="$FROM_ABS"
    SUMS_PATH="$(dirname "$FROM_ABS")/SHA256SUMS.txt"
    [ -f "$SUMS_PATH" ] || die 1 "SHA256SUMS.txt not found next to $FROM_ABS. Refusing to install an unverified tarball."
    SOURCE_KIND="$(dirname "$FROM_ABS")"
  else
    die 2 "--from path does not exist: $FROM_ABS"
  fi
else
  TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
  if [ -n "$REQUESTED_VERSION" ]; then
    TAG="v$REQUESTED_VERSION"
    log "Resolving release v$REQUESTED_VERSION from GitHub (pinned)"
  else
    log "Resolving the latest release from GitHub"
    TAG=""
    EFFECTIVE="$(curl -sSL --connect-timeout 15 --max-time 60 -o /dev/null -w '%{url_effective}' \
      "https://github.com/$REPO/releases/latest" 2>/dev/null || true)"
    case "$EFFECTIVE" in
      */releases/tag/v[0-9]*.[0-9]*.[0-9]*) TAG="${EFFECTIVE##*/}" ;;
    esac
    if [ -z "$TAG" ]; then
      API_URL="https://api.github.com/repos/$REPO/releases/latest"
      if [ -n "$TOKEN" ]; then
        API_RESP="$(curl -sSL --connect-timeout 15 --max-time 60 -w '\n%{http_code}' \
          -H 'Accept: application/vnd.github+json' -H "Authorization: Bearer $TOKEN" "$API_URL" || true)"
      else
        API_RESP="$(curl -sSL --connect-timeout 15 --max-time 60 -w '\n%{http_code}' \
          -H 'Accept: application/vnd.github+json' "$API_URL" || true)"
      fi
      API_CODE="$(printf '%s\n' "$API_RESP" | tail -n 1)"
      API_BODY="$(printf '%s\n' "$API_RESP" | sed '$d')"
      case "$API_CODE" in
        200) TAG="$(printf '%s\n' "$API_BODY" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)" ;;
        403|429) die 2 "GitHub API rate limit (HTTP $API_CODE). Set GITHUB_TOKEN/GH_TOKEN, or pass --version/--from." ;;
        404) die 2 "No 'latest' release for $REPO (HTTP 404). Pass --version <tag> or --from <local release dir>." ;;
        *) die 2 "could not resolve the latest release (HTTP $API_CODE). Pass --version <tag> or --from <local release dir>." ;;
      esac
      [ -n "$TAG" ] || die 2 "could not parse tag_name from the GitHub API response; pass --version <tag>"
    fi
    REQUESTED_VERSION="${TAG#v}"
    log "Latest release: $TAG"
  fi
  DOWNLOAD_BASE="https://github.com/$REPO/releases/download/$TAG"
  SOURCE_KIND="$DOWNLOAD_BASE"
  SUMS_PATH="$TMP_ROOT/SHA256SUMS.txt"
  # Checksums come from the primary host only; the mirror is an availability fallback
  # for assets, never the source of truth for a digest.
  SUMS_CODE="$(curl -sSL --connect-timeout 15 --max-time 120 -w '%{http_code}' \
    "$DOWNLOAD_BASE/SHA256SUMS.txt" -o "$SUMS_PATH" 2>/dev/null || true)"
  case "$SUMS_CODE" in
    200) ok "SHA256SUMS.txt downloaded from the release" ;;
    404) die 1 "Release $TAG has no SHA256SUMS.txt. Refusing to install without integrity data." ;;
    *) die 2 "could not download SHA256SUMS.txt (HTTP $SUMS_CODE). Pass --from <local release dir>, or retry." ;;
  esac
fi

# ---------------------------------------------------------------- pick the asset
SUMS_VERSION="$(sed -n 's/^#[[:space:]]*version:[[:space:]]*\([0-9][^[:space:]]*\).*/\1/p' "$SUMS_PATH" | head -1)"
if grep -Evq '^[[:space:]]*(#|$)|^[0-9a-fA-F]{64}[[:space:]]+\*?[^[:space:]]+$' "$SUMS_PATH"; then
  die 1 "SHA256SUMS.txt has unparsable lines; refusing to guess"
fi

if [ -z "$ASSET_PATH" ]; then
  if [ -n "$REQUESTED_VERSION" ] && [ -n "$(lookup_sum "pcb-auto-$REQUESTED_VERSION.tgz")" ]; then
    ASSET_NAME="pcb-auto-$REQUESTED_VERSION.tgz"
  else
    CANDIDATES="$(awk 'NF>=2 { f=$2; sub(/^\*/,"",f); if (f ~ /^pcb-auto-[0-9]+\.[0-9]+\.[0-9]+.*\.tgz$/) print f }' "$SUMS_PATH")"
    COUNT="$(printf '%s\n' "$CANDIDATES" | grep -c . || true)"
    if [ "$COUNT" = "0" ]; then die 1 "SHA256SUMS.txt lists no pcb-auto-<version>.tgz asset"; fi
    if [ "$COUNT" != "1" ]; then
      die 1 "SHA256SUMS.txt lists several pcb-auto tarballs; pass --version to pick one"
    fi
    ASSET_NAME="$CANDIDATES"
  fi
  case "$ASSET_NAME" in
    pcb-auto-*.tgz) ASSET_VERSION="${ASSET_NAME#pcb-auto-}"; ASSET_VERSION="${ASSET_VERSION%.tgz}" ;;
    *) die 1 "unexpected asset name: $ASSET_NAME" ;;
  esac
  if [ -n "$REQUESTED_VERSION" ] && [ "$ASSET_VERSION" != "$REQUESTED_VERSION" ]; then
    die 1 "requested version $REQUESTED_VERSION but SHA256SUMS.txt offers $ASSET_VERSION"
  fi
  if [ -n "$SUMS_VERSION" ] && [ "$SUMS_VERSION" != "$ASSET_VERSION" ]; then
    die 1 "SHA256SUMS.txt is internally inconsistent: version line $SUMS_VERSION vs asset $ASSET_VERSION"
  fi
  if [ -n "$DOWNLOAD_BASE" ]; then
    ASSET_PATH="$TMP_ROOT/$ASSET_NAME"
    log "Downloading $ASSET_NAME"
    PRIMARY="$DOWNLOAD_BASE/$ASSET_NAME"
    GOT=0
    for attempt in 1 2 3; do
      if curl -fsSL --connect-timeout 15 --max-time 300 "$PRIMARY" -o "$ASSET_PATH" 2>/dev/null; then GOT=1; break; fi
      warn "download attempt $attempt/3 failed for $ASSET_NAME"
      rm -f "$ASSET_PATH"
    done
    if [ "$GOT" != "1" ]; then
      case "$GITHUB_PROXY" in
        ''|off|OFF|Off|none) die 2 "download failed: $PRIMARY (no mirror configured; set PCB_AUTO_GITHUB_PROXY or pass --from)" ;;
      esac
      case "$GITHUB_PROXY" in
        *'{url}'*) MIRROR="${GITHUB_PROXY//\{url\}/$PRIMARY}" ;;
        *) MIRROR="${GITHUB_PROXY%/}/$PRIMARY" ;;
      esac
      warn "GitHub failed; trying mirror for $ASSET_NAME (checksum still verified)"
      curl -fsSL --connect-timeout 15 --max-time 300 "$MIRROR" -o "$ASSET_PATH" \
        || die 2 "GitHub and mirror downloads both failed for $ASSET_NAME"
    fi
  else
    ASSET_PATH="$SOURCE_KIND/$ASSET_NAME"
    [ -f "$ASSET_PATH" ] || die 1 "asset listed in SHA256SUMS.txt does not exist: $ASSET_PATH"
  fi
else
  ASSET_NAME="$(basename "$ASSET_PATH")"
  case "$ASSET_NAME" in
    pcb-auto-*.tgz) ASSET_VERSION="${ASSET_NAME#pcb-auto-}"; ASSET_VERSION="${ASSET_VERSION%.tgz}" ;;
    *) die 2 "cannot infer the version from '$ASSET_NAME'; rename it or pass --version" ;;
  esac
  if [ -n "$REQUESTED_VERSION" ] && [ "$ASSET_VERSION" != "$REQUESTED_VERSION" ]; then
    die 1 "requested version $REQUESTED_VERSION but the tarball is $ASSET_VERSION"
  fi
  if [ -n "$SUMS_VERSION" ] && [ "$SUMS_VERSION" != "$ASSET_VERSION" ]; then
    die 1 "SHA256SUMS.txt is internally inconsistent: version line $SUMS_VERSION vs tarball $ASSET_VERSION"
  fi
  [ -n "$(lookup_sum "$ASSET_NAME")" ] || die 1 "no checksum for $ASSET_NAME in SHA256SUMS.txt; refusing to install"
fi

log "Release: pcb-auto $ASSET_VERSION  (asset: $ASSET_NAME)"

# ---------------------------------------------------------------- SHA256 gate
EXPECTED_HASH="$(lookup_sum "$ASSET_NAME")"
[ -n "$EXPECTED_HASH" ] || die 1 "missing/duplicate/invalid checksum for $ASSET_NAME; nothing installed"
ASSET_BYTES="$(wc -c < "$ASSET_PATH" | tr -d ' ')"
log "Verifying SHA256 of $ASSET_NAME ($ASSET_BYTES bytes)"
ACTUAL_HASH="$(sha256_of "$ASSET_PATH")"
if [ "$ACTUAL_HASH" != "$EXPECTED_HASH" ]; then
  printf '       expected %s\n       actual   %s\n' "$EXPECTED_HASH" "$ACTUAL_HASH" >&2
  die 1 "checksum mismatch for $ASSET_NAME; nothing installed"
fi
ok "sha256 verified: $ASSET_NAME"

# ---------------------------------------------------------------- archive shape
command -v tar >/dev/null 2>&1 || die 2 "tar is required"
if ! tar -tzf "$ASSET_PATH" > "$TMP_ROOT/list.txt" 2>/dev/null; then
  die 1 "the tarball cannot be read by tar; nothing installed"
fi
grep -qx 'package.json' "$TMP_ROOT/list.txt" || die 1 "the tarball has no package.json at its root; nothing installed"
grep -qx 'cli/pcb.mjs' "$TMP_ROOT/list.txt" || die 1 "the tarball has no cli/pcb.mjs; nothing installed"
ENTRY_COUNT="$(grep -c . "$TMP_ROOT/list.txt" || true)"
# Read package.json out of the archive without extracting it (tar -O writes to stdout).
if ! tar -xzf "$ASSET_PATH" -O package.json > "$TMP_ROOT/package.json" 2>/dev/null; then
  die 1 "cannot read package.json inside the tarball; nothing installed"
fi
ARCHIVE_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$TMP_ROOT/package.json" | head -1)"
if [ "$ARCHIVE_VERSION" != "$ASSET_VERSION" ]; then
  die 1 "version mismatch: archive package.json says $ARCHIVE_VERSION, SHA256SUMS.txt says $ASSET_VERSION; nothing installed"
fi
ok "archive is pcb-auto $ARCHIVE_VERSION with $ENTRY_COUNT entries"

# ---------------------------------------------------------------- node
NODE_BIN="${PCB_AUTO_NODE:-$(command -v node 2>/dev/null || true)}"
[ -n "$NODE_BIN" ] || die 2 "node was not found. Install Node.js >= 18.17 (https://nodejs.org), then re-run."
NODE_RAW="$("$NODE_BIN" --version 2>/dev/null || true)"
NODE_NUM="$(printf '%s\n' "$NODE_RAW" | sed -n 's/^v\([0-9][0-9]*\)\.\([0-9][0-9]*\)\..*/\1 \2/p')"
[ -n "$NODE_NUM" ] || die 2 "cannot parse the node version: '$NODE_RAW'"
NODE_MAJOR="${NODE_NUM%% *}"
NODE_MINOR="${NODE_NUM##* }"
if [ "$NODE_MAJOR" -lt 18 ] || { [ "$NODE_MAJOR" -eq 18 ] && [ "$NODE_MINOR" -lt 17 ]; }; then
  die 2 "node $NODE_RAW is too old; pcb-auto needs >= 18.17 (core/ops.mjs uses AbortSignal.any)"
fi
ok "node $NODE_RAW at $NODE_BIN"

EXISTING_VERSION=""
if [ -f "$INSTALL_DIR/package.json" ]; then
  EXISTING_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$INSTALL_DIR/package.json" | head -1)"
fi

if [ "$MODE" = "check" ]; then
  log "Check summary"
  detail "target install dir : $INSTALL_DIR"
  if [ -n "$EXISTING_VERSION" ]; then detail "  currently installed: pcb-auto $EXISTING_VERSION"; else detail "  currently installed: nothing"; fi
  detail "source             : $SOURCE_KIND"
  detail "release            : pcb-auto $ASSET_VERSION (from SHA256SUMS.txt)"
  detail "asset              : $ASSET_NAME ($ASSET_BYTES bytes)"
  detail "sha256             : $ACTUAL_HASH == expected  OK"
  detail "archive            : $ENTRY_COUNT entries, package.json $ARCHIVE_VERSION, cli/pcb.mjs present"
  detail "node               : $NODE_RAW"
  detail "tar                : $(command -v tar)"
  detail "preserve mode      : $([ "$PRESERVE" = "1" ] && echo ON || echo off)"
  printf '\n'
  ok "check passed - nothing was written"
  exit 0
fi

# ---------------------------------------------------------------- extract + install
PARENT_DIR="$(dirname "$INSTALL_DIR")"
mkdir -p "$PARENT_DIR" || die 2 "cannot create $PARENT_DIR"
STAGE_DIR="$(mktemp -d "$PARENT_DIR/.pcb-auto-stage.XXXXXX")" || die 2 "cannot create a staging directory under $PARENT_DIR"
log "Extracting to a staging directory: $STAGE_DIR"
tar -xzf "$ASSET_PATH" -C "$STAGE_DIR" || die 1 "tar failed to extract the release; nothing installed"
[ -f "$STAGE_DIR/package.json" ] || die 1 "extracted archive has no package.json at its root; nothing installed"
STAGED_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$STAGE_DIR/package.json" | head -1)"
if [ "$STAGED_VERSION" != "$ASSET_VERSION" ]; then
  die 1 "version reconciliation failed before install: staged package.json=$STAGED_VERSION, release=$ASSET_VERSION"
fi
[ -f "$STAGE_DIR/cli/pcb.mjs" ] || die 1 "extracted archive has no cli/pcb.mjs; nothing installed"

if [ "$PRESERVE" = "1" ] && [ -e "$INSTALL_DIR" ]; then
  log "Merging into the existing install (preserve mode: existing files are kept)"
  KEPT=0
  # List files with node instead of find: on Git Bash/MSYS a Windows FIND.EXE can
  # shadow the POSIX find and fail with "Parameter format not correct".
  "$NODE_BIN" -e '
    const fs = require("fs"), path = require("path");
    const walk = (dir, rel) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? rel + "/" + e.name : e.name;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, r);
        else if (e.isFile()) console.log(r);
      }
    };
    walk(process.argv[1], "");
  ' "$STAGE_DIR" > "$TMP_ROOT/files.txt"
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    dest="$INSTALL_DIR/$rel"
    if [ "$rel" != "package.json" ] && [ -e "$dest" ]; then
      KEPT=$((KEPT + 1))
      continue
    fi
    mkdir -p "$(dirname "$dest")"
    cp "$STAGE_DIR/$rel" "$dest"
  done < "$TMP_ROOT/files.txt"
  ok "merged; $KEPT existing local file(s) were kept (package.json is always refreshed)"
else
  BACKUP_DIR=""
  if [ -e "$INSTALL_DIR" ]; then
    BACKUP_DIR="$INSTALL_DIR.previous-$(date +%Y%m%d%H%M%S)"
    log "Moving the previous install aside: $BACKUP_DIR"
    mv "$INSTALL_DIR" "$BACKUP_DIR" || die 2 "could not move the existing install aside; nothing installed"
  fi
  if ! mv "$STAGE_DIR" "$INSTALL_DIR"; then
    if [ -n "$BACKUP_DIR" ] && [ -e "$BACKUP_DIR" ]; then mv "$BACKUP_DIR" "$INSTALL_DIR" || true; fi
    die 2 "could not move the new tree into place; the previous install was restored"
  fi
  STAGE_DIR=""
  if [ -n "$BACKUP_DIR" ] && [ -e "$BACKUP_DIR" ]; then rm -rf "$BACKUP_DIR"; fi
  ok "installed -> $INSTALL_DIR"
fi

# ---------------------------------------------------------------- reconciliation
log "Version reconciliation and smoke test"
INSTALLED_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$INSTALL_DIR/package.json" | head -1)"
[ -n "$INSTALLED_VERSION" ] || die 1 "installed package.json is unreadable after install; the install is NOT complete"
if [ "$INSTALLED_VERSION" != "$ASSET_VERSION" ]; then
  die 1 "version reconciliation failed: installed package.json=$INSTALLED_VERSION, SHA256SUMS.txt=$ASSET_VERSION. The install is NOT complete."
fi
ok "package.json version = $INSTALLED_VERSION (matches SHA256SUMS.txt)"
if ! CLI_OUT="$("$NODE_BIN" "$INSTALL_DIR/cli/pcb.mjs" list 2>&1)"; then
  printf '%s\n' "$CLI_OUT" >&2
  die 1 "the installed CLI does not run: node cli/pcb.mjs list failed"
fi
case "$CLI_OUT" in
  *'"ok": true'*|*'"ok":true'*) ;;
  *) printf '%s\n' "$CLI_OUT" >&2; die 1 "the installed CLI printed no ok:true JSON envelope; the install is NOT complete." ;;
esac
ok "node cli/pcb.mjs list -> ok:true"

# ---------------------------------------------------------------- PATH
PATH_LINE="export PATH=\"$INSTALL_DIR:\$PATH\""
case ":${PATH:-}:" in
  *":$INSTALL_DIR:"*) ok "$INSTALL_DIR is already in PATH" ;;
  *)
    if [ "$ADD_TO_PATH" = "1" ] && [ "$IS_MSYS" = "0" ]; then
      RC_FILE=""
      case "$(basename "${SHELL:-}")" in
        zsh) RC_FILE="$HOME/.zshrc" ;;
        bash) RC_FILE="$HOME/.bashrc" ;;
      esac
      if [ -n "$RC_FILE" ] && [ -f "$RC_FILE" ] && grep -q 'pcb-auto (added by install.sh)' "$RC_FILE"; then
        ok "already appended to $RC_FILE (pcb-auto PATH block present)"
      elif [ -n "$RC_FILE" ]; then
        {
          printf '\n# pcb-auto (added by install.sh)\n'
          printf '%s\n' "$PATH_LINE"
        } >> "$RC_FILE"
        ok "appended to $RC_FILE (user-scope only; nothing system-wide changed)"
        detail "undo: delete the 3 lines after the '# pcb-auto (added by install.sh)' marker"
      else
        warn "could not detect a shell rc file; add this line yourself (user scope only):"
        detail "$PATH_LINE"
      fi
    else
      warn "$INSTALL_DIR is not in PATH (nothing system-wide was changed)"
      detail "add to ~/.bashrc or ~/.zshrc (user scope only):"
      detail "$PATH_LINE"
      detail "or re-run with --add-to-path"
    fi
    ;;
esac

# ---------------------------------------------------------------- next steps
printf '\n'
ok "pcb-auto $INSTALLED_VERSION installed -> $INSTALL_DIR"
printf '\nNext steps:\n'
printf '  1. Use it right away (no PATH change needed):\n'
printf '       node "%s/cli/pcb.mjs" list\n' "$INSTALL_DIR"
printf '       node "%s/cli/pcb.mjs" fabcheck examples/d1\n' "$INSTALL_DIR"
printf '\n'
printf '  2. Connect an AI client (19 clients, prints config; --write only edits the repo):\n'
printf '       node "%s/install/install.mjs" --list\n' "$INSTALL_DIR"
printf '\n'
printf '  3. MCP server (any MCP client):\n'
printf '       node "%s/mcp/server.mjs"   (stdio; set PCB_AUTO_ROOT=%s)\n' "$INSTALL_DIR" "$INSTALL_DIR"
printf '\n'
warn 'Installed and runnable is NOT the same as "can draw a board".'
detail 'build needs Windows + PowerShell 7 + LCEDA Pro 4.1.111 (only available on Windows).'
detail 'idea-to-design / fabcheck / census / verify / doctor are the cross-platform ops (census and verify need Python 3).'
detail 'Optional: npm install in the install dir enables the acorn/eslint-scope check in doctor (dev deps are not shipped).'
printf '\nDocs: https://github.com/%s  (install/README.md explains checksums and boundaries)\n' "$REPO"
exit 0
