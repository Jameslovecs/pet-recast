#!/bin/bash
set -e
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then python3 -m venv .venv; fi
if ! .venv/bin/python -c 'import onnxruntime,cv2,fastapi,uvicorn,imageio_ffmpeg,multipart,PIL' 2>/dev/null; then
  .venv/bin/pip install -r requirements-local.txt
fi
.venv/bin/python setup_local.py
if curl -fsS http://127.0.0.1:8765/api/health 2>/dev/null | .venv/bin/python -c 'import sys,json;assert json.load(sys.stdin).get("local")' 2>/dev/null; then
  open http://127.0.0.1:8765/
  exit 0
fi
.venv/bin/python local_server.py &
pet_recast_pid=$!
trap 'kill "$pet_recast_pid" 2>/dev/null || true' EXIT INT TERM
for attempt in {1..40}; do
  if curl -fsS http://127.0.0.1:8765/api/health >/dev/null 2>&1; then
    open http://127.0.0.1:8765/
    break
  fi
  sleep 0.25
done
wait "$pet_recast_pid"
