"""Database maintenance: `python scripts/db.py init` or `... reset` (deletes local simulator data)."""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "services" / "simulator-api")]
from app.db import Database  # noqa: E402

path = Path(os.getenv("SIM_DB_PATH") or ROOT / "data" / "companion.sqlite3")
action = sys.argv[1] if len(sys.argv) > 1 else "init"
if action == "reset":
    path.unlink(missing_ok=True)
elif action != "init":
    sys.exit("usage: db.py [init|reset]")
Database(str(path))
print(f"database {action} complete: {path}")
