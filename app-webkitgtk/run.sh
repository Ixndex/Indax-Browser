#!/usr/bin/env bash
# Arranca Indax (WebKitGTK). Usa el python3 del sistema (PyGObject/WebKit ahí).
exec /usr/bin/python3 "$(dirname "${BASH_SOURCE[0]}")/indax.py" "$@"
