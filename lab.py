#!/usr/bin/env python3
"""Local Muse 2 EEG collection and held-out binary-intent experiment."""
import argparse
from datetime import datetime
from pathlib import Path
import sys
import time

import numpy as np
from scipy.signal import welch
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score, confusion_matrix
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

LABELS = ["NO", "YES"]
CHANNELS = ["TP9", "AF7", "AF8", "TP10"]


class Muse:
    def __init__(self, serial=None):
        from brainflow.board_shim import BoardShim, BoardIds, BrainFlowInputParams
        self.board_id = BoardIds.MUSE_2_BOARD.value
        params = BrainFlowInputParams()
        if serial:
            params.serial_number = serial
        self.board = BoardShim(self.board_id, params)
        self.eeg = BoardShim.get_eeg_channels(self.board_id)
        self.fs = BoardShim.get_sampling_rate(self.board_id)

    def __enter__(self):
        self.board.prepare_session()
        try:
            self.board.start_stream()
        except BaseException:
            self.board.release_session()
            raise
        return self

    def __exit__(self, *args):
        try:
            self.board.stop_stream()
        finally:
            self.board.release_session()

    def read(self, seconds):
        """Flush stale samples, then collect a fixed number of new samples."""
        self.board.get_board_data()
        n = round(seconds * self.fs)
        chunks, count = [], 0
        deadline = time.monotonic() + seconds + 8
        while count < n:
            if time.monotonic() > deadline:
                raise TimeoutError("Not enough EEG data; check fit, battery and Bluetooth.")
            d = self.board.get_board_data()[self.eeg, :]
            if d.shape[1]:
                chunks.append(d)
                count += d.shape[1]
            else:
                time.sleep(.05)
        return np.concatenate(chunks, axis=1)[:, :n]


def quality(epoch):
    return np.ptp(epoch, axis=1), np.std(epoch, axis=1)


def features(epoch, fs):
    # Power spectral density from each channel, using 1-second windows.
    f, p = welch(epoch, fs=fs, nperseg=min(fs, epoch.shape[-1]), axis=-1)
    rows = []
    for lo, hi in [(2, 4), (4, 8), (8, 13), (13, 20), (20, 30)]:
        rows.extend(np.log10(np.mean(p[:, (f >= lo) & (f < hi)], axis=1) + 1e-10))
    # These may include muscle/eye artifacts; report performance as discrimination,
    # not proof of reading thoughts.
    rows.extend(np.log10(np.std(epoch, axis=1) + 1e-6))
    return np.asarray(rows)


def check(args):
    print("Connecting to Muse 2. Close the Muse app on your phone first.")
    with Muse(args.device) as m:
        print(f"Connected: {len(m.eeg)} EEG channels at {m.fs} Hz.")
        for i in range(5):
            x = m.read(2)
            peak, sd = quality(x)
            print(f"Window {i+1}/5 | peak-to-peak µV: " +
                  "  ".join(f"{c}:{v:.1f}" for c, v in zip(CHANNELS, peak)))
            if np.any(sd < .01):
                print("A channel appears nearly flat; check sensor contact.")
        print("Raw data received. This is a connectivity check, not a clinical quality assessment.")


def save_session(path, x, y, fs, mode, planned):
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, eeg=np.stack(x), labels=np.asarray(y), fs=fs,
                        channels=np.array(CHANNELS), mode=mode, planned=np.asarray(planned))
    print(f"Saved {len(y)} labeled epochs to {path}")


def collect(args):
    if args.trials < 8 or args.trials % 2:
        raise SystemExit("--trials must be even and >= 8")
    order = np.repeat([0, 1], args.trials // 2)
    np.random.default_rng(args.seed).shuffle(order)
    path = Path(args.output or f"data/{datetime.now():%Y%m%d-%H%M%S-%f}.npz")
    if path.suffix != ".npz":
        raise SystemExit("Output must end with .npz")
    if path.exists():
        raise SystemExit("Output already exists; choose a new filename.")
    print("Sit still, keep eyes open on the same spot, and avoid intentional blinking, jaw or head motion.")
    print("A prompt appears briefly. After it disappears, silently think the word until the trial ends.")
    input("Wear the headband, close other Muse-connected apps, then press Enter: ")
    x, y = [], []
    with Muse(args.device) as m:
        print("Connected. Settling for 3 seconds.")
        time.sleep(3)
        try:
            for i, label in enumerate(order):
                print(f"\033[2J\033[HTrial {i+1}/{len(order)}\n\n{LABELS[label]}", flush=True)
                time.sleep(1.5)
                print("\033[2J\033[H\n\n+", flush=True)
                time.sleep(1.25)
                epoch = m.read(args.seconds)
                x.append(epoch)
                y.append(label)
                print("\033[2J\033[HRest.", flush=True)
                time.sleep(1.5)
        except KeyboardInterrupt:
            print("\nInterrupted; preserving completed trials.")
        finally:
            if x:
                save_session(path, x, y, m.fs, "silent_word", order)


def load_session(path):
    with np.load(path, allow_pickle=False) as d:
        fs = int(d["fs"])
        eeg, labels = d["eeg"], d["labels"]
        if eeg.ndim != 3 or eeg.shape[1] != 4 or eeg.shape[0] != labels.size:
            raise ValueError(f"Invalid EEG dimensions: {path}")
        if str(d["mode"]) != "silent_word":
            raise ValueError(f"Unsupported session mode: {path}")
        x = np.array([features(e, fs) for e in eeg])
        if not np.isfinite(x).all():
            raise ValueError(f"Non-finite EEG feature values: {path}")
        if set(labels.tolist()) != {0, 1}:
            raise ValueError(f"Session must contain both labels: {path}")
        return x, labels


def evaluate(args):
    if any(Path(p).resolve() == Path(args.test).resolve() for p in args.train):
        raise SystemExit("Training and test sessions must be different files.")
    train = [load_session(p) for p in args.train]
    x = np.concatenate([a for a, _ in train])
    y = np.concatenate([b for _, b in train])
    xt, yt = load_session(args.test)
    model = make_pipeline(StandardScaler(),
                          LogisticRegression(C=0.1, class_weight="balanced", max_iter=1000))
    model.fit(x, y)
    pred = model.predict(xt)
    score = balanced_accuracy_score(yt, pred)
    matrix = confusion_matrix(yt, pred, labels=[0, 1])
    rng = np.random.default_rng(42)
    null = np.array([balanced_accuracy_score(rng.permutation(yt), pred) for _ in range(1000)])
    p = (1 + (null >= score).sum()) / (len(null) + 1)
    print(f"Training: {len(y)} trials; untouched test: {len(yt)} trials")
    print(f"Held-out balanced accuracy: {score:.1%} (chance benchmark: 50%)")
    print(f"Permutation p-value (exploratory): {p:.3f}")
    print("Confusion matrix (actual rows, predicted columns; NO then YES):")
    print(matrix)
    print("This measures repeatable signal discrimination, not thought-reading.")
    print("Do not treat this as reliable unless repeated independent sessions agree.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, fn in [("check", check), ("collect", collect)]:
        s = sub.add_parser(name)
        s.add_argument("--device", help="Optional Bluetooth name, e.g. Muse-ABCD")
        if name == "collect":
            s.add_argument("--trials", type=int, default=24)
            s.add_argument("--seconds", type=int, default=4, choices=range(2, 11))
            s.add_argument("--seed", type=int)
            s.add_argument("--output")
        s.set_defaults(func=fn)
    s = sub.add_parser("evaluate")
    s.add_argument("--train", nargs="+", required=True)
    s.add_argument("--test", required=True)
    s.set_defaults(func=evaluate)
    args = p.parse_args()
    try:
        args.func(args)
    except (TimeoutError, ValueError) as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
