#!/usr/bin/env bash
set -e
here="$(dirname "$0")"
cp -r "$here/../_projects/next/." .
if [ -d "$here/files" ]; then cp -r "$here/files/." .; fi
