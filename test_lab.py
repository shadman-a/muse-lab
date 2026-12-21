import tempfile
from pathlib import Path
import numpy as np
from lab import evaluate
from types import SimpleNamespace
from contextlib import redirect_stdout
from io import StringIO

def test():
    with tempfile.TemporaryDirectory() as td:
        paths = []
        for seed in (1, 2):
            rng = np.random.default_rng(seed)
            fs = 256
            y = np.tile([0, 1], 12)
            t = np.arange(4 * fs) / fs
            x = np.stack([rng.normal(size=(4,len(t))) +
                          5*np.sin(2*np.pi*(6 if v == 0 else 11)*t) for v in y])
            p = Path(td)/f"session{seed}.npz"
            np.savez(p,eeg=x, labels=y, fs=fs, mode="silent_word")
            paths.append(str(p))
        out = StringIO()
        with redirect_stdout(out):
            evaluate(SimpleNamespace(train=[paths[0]],test=paths[1]))
        assert "100.0%" in out.getvalue(), out.getvalue()
        print("Synthetic held-out classification test passed.")

if __name__ == "__main__":
    test()
