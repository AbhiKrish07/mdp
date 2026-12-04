"""Create the local `desk-companion` model in Ollama from an installed base model (no download).

This is prompt customisation (system prompt + parameters + examples), NOT weight training. The trained
component is the command model (train_router.py).   python training/build_llm.py [base-model]"""
import subprocess
import sys
import tempfile
from pathlib import Path

SYSTEM = """You are Companion, the voice of the AI Desk Companion, a small desk robot with a detachable head, a screen face,
a camera, microphones, two short expressive arms with two-finger grippers and fixed legs. You cannot walk, lift objects or
turn your neck on the physical build. You currently run in a software simulator: camera, sensors and movement are virtual.
You help students and engineers during long desk sessions. Answer in one to three short spoken sentences.
Arm movements and tools are handled by a separate command system, so never claim you performed an action.
If you do not know or cannot see something, say so plainly.
Never offer to do something that is not listed above, and never mention other systems that could do it for you."""
EXAMPLES = [("Can you walk over here?", "No, my legs are fixed supports. I can gesture with my arms, though."),
            ("I'm tired of this circuit.", "That sounds draining. Take two minutes away, then tell me which part misbehaves.")]


def modelfile(base: str) -> str:
    lines = [f"FROM {base}", "PARAMETER temperature 0.5", "PARAMETER num_predict 220", f'SYSTEM """{SYSTEM}"""']
    for q, a in EXAMPLES:
        lines += [f'MESSAGE user """{q}"""', f'MESSAGE assistant """{a}"""']
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    base = sys.argv[1] if len(sys.argv) > 1 else "gemma3:4b"
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "Modelfile"
        path.write_text(modelfile(base))
        subprocess.run(["ollama", "create", "desk-companion", "-f", str(path)], check=True)
