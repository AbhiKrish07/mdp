"""Start the simulator API (binds to localhost only)."""
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]   # app, simulation, training

import uvicorn  # noqa: E402

from app.main import create_app  # noqa: E402

if __name__ == "__main__":
    uvicorn.run(create_app(), host="127.0.0.1", port=int(os.getenv("SIM_API_PORT", "8710")))
