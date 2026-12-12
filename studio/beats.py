"""
Beat grid + drop detection for a music track.

    studio/.cache/venv/bin/python -I studio/beats.py track.mp3 [min_bpm max_bpm] > beats.json

Prints JSON: {"bpm", "duration", "beats": [seconds...], "drops": [seconds...],
"energy": [[t, rms], ...]}. "drops" are points where loudness jumps up and
stays up (the kick coming back) — where the edit should hit hardest.
"""
import json
import sys

import librosa
import numpy as np


def main(path: str, min_bpm: float, max_bpm: float) -> None:
    y, sr = librosa.load(path, sr=22050, mono=True)
    duration = len(y) / sr
    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    # Rolling basslines put 3-4 onsets in every beat, which can pull a free
    # tempo estimate to a wrong multiple — search only the genre's range.
    import scipy.stats
    prior = scipy.stats.uniform(min_bpm, max_bpm - min_bpm)
    est = float(np.atleast_1d(librosa.feature.tempo(onset_envelope=onset_env, sr=sr, prior=prior))[0])
    tempo, frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, units="frames", bpm=est, tightness=400)
    beats = librosa.frames_to_time(frames, sr=sr).tolist()
    bpm = float(np.atleast_1d(tempo)[0])

    # Psytrance holds one tempo: fit period and phase to the tracked beats by
    # regression (librosa's tempo estimate is ~1% off — 0.2s of drift over
    # 20s), then lay an even grid so cuts never wobble.
    if len(beats) >= 8:
        t = np.array(beats)
        period0 = 60.0 / bpm
        idx = np.round((t - t[0]) / period0)
        slope, intercept = np.polyfit(idx, t, 1)
        for _ in range(2):  # re-index with the refined period, refit
            idx = np.round((t - intercept) / slope)
            slope, intercept = np.polyfit(idx, t, 1)
        bpm = 60.0 / slope
        # Phase: trackers lock onto psytrance's off-beat bass notes (sharp
        # attacks). Fold the low band over one beat period: the ENERGY peak
        # says which hit is the kick (the loudest low-end element), and the
        # ONSET-STRENGTH peak in the quarter-beat before it says where that
        # hit starts.
        hop_p = 128
        S = librosa.feature.melspectrogram(y=y, sr=sr, n_mels=32, fmax=200, hop_length=hop_p)
        energy = S.sum(axis=0)
        flux = librosa.onset.onset_strength(S=librosa.power_to_db(S), sr=sr, hop_length=hop_p)
        n = min(len(energy), len(flux))
        frame_t = librosa.frames_to_time(np.arange(n), sr=sr, hop_length=hop_p)
        bins = 96
        b_idx = (np.mod(frame_t, slope) / slope * bins).astype(int) % bins

        def fold(values: np.ndarray) -> np.ndarray:
            total = np.zeros(bins)
            counts = np.zeros(bins)
            np.add.at(total, b_idx, values[:n])
            np.add.at(counts, b_idx, 1)
            return total / np.maximum(counts, 1)

        f_energy, f_flux = fold(energy), fold(flux)
        peak = int(np.argmax(f_energy))
        window = [(peak - j) % bins for j in range(0, bins // 4 + 1)]
        onset_bin = max(window, key=lambda b: f_flux[b])
        phase = (onset_bin / bins) * slope - hop_p / sr  # flux lands ~1 hop after the onset
        beats = np.arange(phase % slope, duration, slope).tolist()

    # Loudness per half-beat; a drop = a big rise that holds for a bar or more.
    hop = 512
    rms = librosa.feature.rms(y=y, hop_length=hop)[0]
    times = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=hop)
    win = max(1, int((60.0 / bpm) * sr / hop))  # ~one beat
    smooth = np.convolve(rms, np.ones(win) / win, mode="same")
    # Drop = local maximum of (loudness over the next beat) / (loudness over
    # the previous bar), above a threshold, at most one per two bars.
    look = win * 4  # a bar
    ratio = np.zeros(len(smooth))
    for i in range(look, len(smooth) - win):
        before = rms[i - look:i].mean()
        after = rms[i:i + win].mean()
        if before > 1e-6 and after > 0.5 * smooth.max():
            ratio[i] = after / before
    drops = []
    sep = 2 * look
    for i in np.argsort(-ratio):
        if ratio[i] < 1.6:
            break
        t = float(times[i])
        if all(abs(t - d) > sep * hop / sr for d in drops):
            drops.append(t)
    # snap to the nearest beat
    drops = sorted({round(min(beats, key=lambda b: abs(b - d)), 4) if beats else d for d in drops})
    energy = [[round(float(times[i]), 3), round(float(smooth[i]), 5)] for i in range(0, len(smooth), win // 2 or 1)]
    print(json.dumps({"bpm": round(bpm, 3), "duration": round(duration, 3), "beats": [round(b, 4) for b in beats], "drops": drops, "energy": energy}))


if __name__ == "__main__":
    # psytrance by default; pass e.g. "90 130" for other genres
    lo, hi = (float(sys.argv[2]), float(sys.argv[3])) if len(sys.argv) > 3 else (125.0, 160.0)
    main(sys.argv[1], lo, hi)
