# Muse Lab

A local, exploratory experiment to see whether a Muse 2 EEG headband can distinguish your silently thought YES and NO. No LLM or cloud service receives your biometric data.

## Chrome web version

Open https://muse-lab.hdhqqrc6jb.workers.dev in desktop Chrome. No backend or Python installation is required. Power on the Muse 2, close any competing Muse phone app, click **Connect Muse**, and select your headset in Chrome’s Bluetooth picker. Grant macOS Bluetooth permissions if prompted. Four EEG traces will appear; alternatively, choose **Try demo** for synthetic signals.

On iOS, a Web Bluetooth-capable browser such as Bluefy may work. The simplified UUID-string picker includes a **Scan all devices** fallback; choose only your Muse. Mobile bridge compatibility is experimental.

The browser version has a 24-trial randomized YES/NO collection experiment and local JSON export. Each recorded notification includes channel, 16-bit packet sequence, browser-relative arrival time, and 12 decoded samples in microvolts. Arrival timestamps are not exact acquisition times; use packet indices to align data. Browser exports are distinct from the Python NPZ pipeline. Completed trials are auto-backed up in browser-local IndexedDB (with a localStorage fallback). Saved recordings can be restored after refresh. Export supports file sharing, clipboard copying and download. No EEG or personal data is uploaded to Cloudflare. The public static site contains no backend.

Local development: `python3 -m http.server 8765 --bind 127.0.0.1 --directory web`, then open `http://localhost:8765` in Chrome. Run the protocol and fake Bluetooth tests with `node web-test.mjs`. Protocol reference: https://github.com/urish/muse-js and https://github.com/alexandrebarachant/muse-lsl.

## Python Mac setup (alternative)

Charge the Muse 2, put it on, turn it on, and make sure the phone's Muse app is disconnected. Do not manually pair it in macOS Bluetooth settings unless required by your device. The BrainFlow library connects over BLE itself. If you see a macOS Bluetooth permission prompt, allow Terminal (or your terminal app) to access Bluetooth.

Open Terminal in this folder:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -U pip
python -m pip install -r requirements.txt
python app.py
```

Your browser opens a local dashboard. Scan for devices, choose your Muse 2 (or auto-detect), then connect. Live signals appear when packets arrive. Synthetic demo mode works without a headband. Disconnect before running the command-line experiments below. For a terminal connectivity check, run `python lab.py check`.

Use Python 3.11 or 3.12 if wheel installation fails. Optional: use `--device Muse-ABCD` after `check` or `collect` if multiple Muse devices are present. Replace with the actual BLE name.

If connection fails, close the official app, keep the headset close to the Mac, check Bluetooth permissions, and retry. BrainFlow documentation: https://brainflow.readthedocs.io/en/stable/SupportedBoards.html#muse-2

## Experiment

When the connectivity check succeeds:

```sh
python lab.py collect --trials 24 --output data/session1.npz
```

Each trial presents a randomized YES or NO. After the cue disappears, silently think that word for the recording window. Keep posture, gaze and facial muscles similar across both labels. Do not deliberately blink, nod, or tense your jaw to encode answers. Rest when indicated.

Remove and reseat the headband and take a break before collecting a second independent session. Ideally repeat on different days.

```sh
python lab.py collect --trials 24 --output data/session2.npz
python lab.py evaluate --train data/session1.npz --test data/session2.npz
```

Keep session 2 untouched until evaluation. If you tune based on session 2, collect a new independent test session. More trials and independently recorded sessions will be necessary for reliable conclusions.

The raw arrays in each local NPZ file have shape (trials, 4 channels, samples); units are EEG microvolts as returned by BrainFlow. Each file also stores labels and sampling rate. The raw EEG can be inspected independently or used to train a later model.

The baseline classifier uses channel bandpowers and amplitude, with a simple regularized logistic regression. It reports held-out balanced accuracy and an exploratory permutation comparison. Performance above chance alone does not demonstrate thought-reading: eye movements, muscle activity, posture, sensor contact, cue-related effects, and other artifacts can influence the signal. A direct EEG-to-LLM approach should come later, if repeatable information is present.

## Status

The offline feature pipeline and held-out evaluation are testable with synthetic data; headset pairing and live collection must be verified on the actual Mac and Muse 2. This is not a clinical or diagnostic tool, and no action is triggered from its predictions.
