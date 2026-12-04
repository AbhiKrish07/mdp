"""Train the on-device command model:  python training/train_router.py"""
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from simulation.brain import router  # noqa: E402
from training.dataset import TEST, training_pairs  # noqa: E402


def train(epochs=60, lr=4.0, decay=1e-5, seed=7):
    pairs = training_pairs()
    labels = sorted({label for _, label in pairs})
    x = np.stack([router.features(t) for t, _ in pairs])
    y = np.array([labels.index(label) for _, label in pairs])
    counts = Counter(y.tolist())
    sample_weight = np.array([len(y) / (len(labels) * counts[i]) for i in y], dtype=np.float32)   # balance classes
    rng = np.random.default_rng(seed)
    w = np.zeros((router.DIM, len(labels)), dtype=np.float32)
    b = np.zeros(len(labels), dtype=np.float32)
    for _ in range(epochs):
        order = rng.permutation(len(y))
        for start in range(0, len(y), 64):
            i = order[start:start + 64]
            z = x[i] @ w + b
            p = np.exp(z - z.max(axis=1, keepdims=True))
            p /= p.sum(axis=1, keepdims=True)
            p[np.arange(len(i)), y[i]] -= 1
            g = p * sample_weight[i, None] / len(i)
            w -= lr * (x[i].T @ g + decay * w)
            b -= lr * g.sum(axis=0)
    router.MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(router.MODEL_PATH, w=w, b=b, labels=np.array(labels))
    model = router.Router()
    train_acc = float(((x @ w + b).argmax(1) == y).mean())
    results = [(want, text, *model.predict(text)) for want, text in TEST]
    # What the app actually does: below the threshold a request is treated as conversation.
    effective = [(want, text, got if conf >= router.THRESHOLD else "chat", conf) for want, text, got, conf in results]
    metrics = {"intents": len(labels), "training_phrases": len(pairs), "train_accuracy": round(train_acc, 4),
               "held_out_phrases": len(TEST), "held_out_accuracy": round(sum(w_ == g for w_, _, g, _ in effective) / len(TEST), 4),
               "false_actions_on_chat": sum(w_ == "chat" and g != "chat" for w_, _, g, _ in effective),
               "misses": [{"text": t, "expected": w_, "got": g, "confidence": round(c, 2)} for w_, t, g, c in effective if w_ != g]}
    (router.MODEL_PATH.parent / "metrics.json").write_text(json.dumps(metrics, indent=2))
    return metrics


if __name__ == "__main__":
    print(json.dumps(train(), indent=2))
