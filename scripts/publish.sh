#!/bin/bash
# Publishes the app to GitHub Pages: checks that only the app's own code is here, records your
# changes, brings in anything published from another computer, runs the tests, stamps a new version
# and sends it. It asks for your GitHub key every time and stores nothing on this computer.
#
#   scripts/publish.sh --setup YOUR-GITHUB-USERNAME [REPOSITORY]    once per computer (repository: car-maintenance)
#   scripts/publish.sh "What changed"                               every time after that
#   scripts/publish.sh --check                                      run the checks and the tests, publish nothing
#   scripts/publish.sh --local                                      rebuild sw.js for local testing, publish nothing
#
# On a computer that is already signed in to your own GitHub, skip the question with:
#   CAR_REMEMBER_LOGIN=1 scripts/publish.sh "What changed"

set -euo pipefail
cd "$(dirname "$0")/.."

# sw.js and js/version.js are written by this script and by nothing else.
GENERATED="sw.js js/version.js"

stamp() {
  local build="$1" list="'./'" f
  while IFS= read -r f; do list="$list, '$f'"; done < <(find index.html manifest.webmanifest css js icons -type f ! -name '.DS_Store' | LC_ALL=C sort)
  {
    echo "// Generated from sw.template.js by scripts/publish.sh. Edit the template, not this file."
    awk -v build="$build" -v list="$list" '{ gsub(/__BUILD__/, build); gsub(/__FILES__/, list); print }' sw.template.js
  } > sw.js
  printf "// Written by scripts/publish.sh on every publish. Do not edit by hand.\nexport const BUILD = '%s';\n" "$build" > js/version.js
}

in_own_repo() { [ -d .git ] && [ "$(git rev-parse --show-toplevel 2>/dev/null)" = "$(pwd -P)" ]; }

# Every file that would be published: what git already tracks here plus what it would add.
would_publish() {
  if in_own_repo; then git ls-files --cached --others --exclude-standard
  else find . -type f ! -path './.git/*' ! -name '.DS_Store' ! -path './node_modules/*' | sed 's|^\./||'
  fi
}

# The repository this publishes to is public. Only the app's own code may go there: no records,
# no invoices or receipts or pictures of them, no keys, no email addresses. Anything that is not
# on this list stops the publish.
# True when a file is exactly the one that was checked: same_as FILE SHA256
same_as() {
  if [ "$(shasum -a 256 "$1" | cut -d' ' -f1)" = "$2" ]; then return 0; fi
  echo "  not the library file that was checked: $1"; return 1
}

only_code() {
  local bad=0 f
  while IFS= read -r f; do
    [ -f "$f" ] || continue
    case "$f" in
      index.html|manifest.webmanifest|sw.js|sw.template.js|package.json|README.md|LICENSE|CLAUDE.md|.gitignore|.nojekyll) ;;
      css/*.css|js/*.js|icons/*.svg|icons/*.png|tests/*.js|scripts/*.sh|scripts/*.mjs|docs/*.md|robots/*.mjs) ;;
      vendor/pdfjs/LICENSE) ;;
      # The library that opens PDFs (pdf.js 6.5.438, from Mozilla). It is someone else's code, squeezed
      # small, so it is held to its exact contents instead of being read for email addresses.
      vendor/pdfjs/pdf.min.mjs)        same_as "$f" 522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42 || bad=1 ;;
      vendor/pdfjs/pdf.worker.min.mjs) same_as "$f" b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31 || bad=1 ;;
      *) echo "  not part of the app: $f"; bad=1; continue ;;
    esac
    case "$f" in *.png) continue ;; esac
    if grep -qE 'github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{30,}' "$f"; then
      echo "  looks like it holds a key: $f"; bad=1
    fi
    case "$f" in vendor/pdfjs/*.mjs) continue ;; esac
    if grep -E '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}' "$f" | grep -vqE 'noreply|@github\.com'; then
      echo "  holds an email address: $f"; bad=1
    fi
  done < <(would_publish)
  if [ "$bad" = 1 ]; then
    echo "STOP: nothing was published. This folder is for the app's code only."
    echo "Move the files above out of it (records and pictures belong in the private repository), then try again."
    return 1
  fi
}

run_tests() {
  if ! command -v node >/dev/null 2>&1; then echo "node is not installed here, so the tests were skipped."; return 0; fi
  local log
  log="$(mktemp)"
  if ! node --test tests/*.test.js >"$log" 2>&1; then
    cat "$log"; rm -f "$log"
    return 1
  fi
  rm -f "$log"
  echo "Tests passed."
}

if [ "${1:-}" = "--local" ]; then
  stamp dev
  echo "sw.js rebuilt for local testing."
  exit 0
fi

if [ "${1:-}" = "--check" ]; then
  only_code
  echo "Only the app's code is here."
  run_tests || { echo "The tests failed."; exit 1; }
  exit 0
fi

if [ "${1:-}" = "--setup" ]; then
  user="${2:-}"
  repo="${3:-car-maintenance}"
  if [ -z "$user" ]; then echo "Usage: scripts/publish.sh --setup YOUR-GITHUB-USERNAME [REPOSITORY]"; exit 1; fi
  [ -d .git ] || git init -q -b main
  # A GitHub "noreply" address keeps real email addresses out of a public repository.
  git config user.name "$user"
  git config user.email "$user@users.noreply.github.com"
  if git remote get-url origin >/dev/null 2>&1; then
    git remote set-url origin "https://$user@github.com/$user/$repo.git"
  else
    git remote add origin "https://$user@github.com/$user/$repo.git"
  fi
  echo "Ready. This copy publishes to https://github.com/$user/$repo"
  echo "Changes are recorded as $user@users.noreply.github.com, so no real email address is published."
  exit 0
fi

if ! in_own_repo || ! git remote get-url origin >/dev/null 2>&1 || ! git config --local --get user.email >/dev/null; then
  if [ ! -d .git ] && git rev-parse --show-toplevel >/dev/null 2>&1; then
    echo "STOP: this folder is inside another git repository ($(git rev-parse --show-toplevel))."
    echo "Publishing from here could send files from outside the app, so nothing was done."
    exit 1
  fi
  echo "Run this once first:  scripts/publish.sh --setup YOUR-GITHUB-USERNAME"
  exit 1
fi
case "$(git config --local --get user.email)" in
  *@users.noreply.github.com) ;;
  *) echo "STOP: changes here would be recorded under a real email address. Run:  scripts/publish.sh --setup YOUR-GITHUB-USERNAME"; exit 1 ;;
esac

have_head() { git rev-parse --verify -q HEAD >/dev/null; }

# 1. See what is already on GitHub. The repository is public, so reading it needs no key.
anon=(-c credential.helper= -c "credential.https://github.com.helper=")
on_github=false
if GIT_TERMINAL_PROMPT=0 git "${anon[@]}" fetch -q origin main 2>/dev/null; then on_github=true; fi
if ! have_head && $on_github; then
  # First publish from this copy into a repository that already has something in it, such as a README.
  git update-ref "$(git symbolic-ref HEAD)" FETCH_HEAD
  git reset -q
fi

# 2. Check that only code is here, then record your changes. The generated files are left out;
#    they get a commit of their own in step 5.
if have_head; then
  for g in $GENERATED; do git checkout -q HEAD -- "$g" 2>/dev/null || true; done
fi
only_code
if [ -n "$(git status --porcelain)" ]; then
  git add -A
  git commit -q -m "${1:-Update}"
fi
if ! have_head; then echo "There is nothing here to publish yet."; exit 1; fi

# 3. Bring in anything that was published from another computer.
if $on_github && ! git merge-base --is-ancestor FETCH_HEAD HEAD; then
  echo "Bringing in changes that were published from another computer."
  if ! git rebase -q FETCH_HEAD >/dev/null 2>&1; then
    clash="$(git diff --name-only --diff-filter=U | tr '\n' ' ')"
    git rebase --abort
    echo "STOP: this computer and the other one changed the same lines in: $clash"
    echo "Nothing was published, and your work here is untouched."
    echo "To sort it out:  git pull --rebase origin main   then fix the marked lines in those files,"
    echo "                 git add -A && git rebase --continue   and publish again."
    exit 1
  fi
  only_code      # what came from the other computer is held to the same rule
fi
if $on_github && [ "$(git rev-parse HEAD)" = "$(git rev-parse FETCH_HEAD)" ]; then
  echo "Nothing has changed since the last publish."
  exit 0
fi

# 4. Test what is about to go out.
if ! run_tests; then
  echo "The tests failed, so nothing was published. Your changes are recorded on this computer only."
  exit 1
fi

# 5. Stamp a new version. Every device fetches the new files the next time it is online.
build="$(date -u +%Y%m%d-%H%M%S)"
stamp "$build"
git add -A
git commit -q -m "Version $build"

# 6. Send it. If that fails, take the version stamp back off so the next attempt starts clean.
if [ "${CAR_REMEMBER_LOGIN:-}" = "1" ]; then
  sent=true; git push -q -u origin HEAD:main || sent=false
else
  echo "Sending to GitHub. When it asks for a password, paste your publishing key. It is not saved."
  sent=true; git "${anon[@]}" push -q -u origin HEAD:main || sent=false
fi
if ! $sent; then
  git reset -q --hard HEAD~1
  echo "GitHub did not accept it, so nothing was published. Your changes are still recorded here."
  echo "Check the key (it needs Contents: Read and write on this one repository) and try again."
  exit 1
fi
echo "Published version $build. GitHub Pages takes about a minute to show it."
