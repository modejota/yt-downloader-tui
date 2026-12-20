import { AudioSample } from "mediabunny";

/** Target RMS loudness (~-14 dBFS, matching modern streaming loudness targets). */
const TARGET_RMS = 10 ** (-14 / 20);

/** Peak ceiling (~-1 dBFS) to prevent inter-sample clipping. */
const PEAK_CEILING = 10 ** (-1 / 20);

/** Silence gate (~-50 dBFS) so quiet gaps and fade-outs are not amplified into noise. */
const SILENCE_FLOOR = 10 ** (-50 / 20);

/** Cap boost at +12 dB (4x) and attenuation at -12 dB (0.25x). */
const MAX_GAIN = 4.0;

const MIN_GAIN = 0.25;

/** Envelope smoothing factors (faster attenuation on loud transients, gentler boost). */
const ATTACK_ALPHA = 0.35;

const RELEASE_ALPHA = 0.08;

/**
 * Returns a stateful streaming sample processor that normalizes audio loudness toward -14 dBFS
 * RMS while limiting peaks below -1 dBFS.
 */
export function createAudioNormalizer(): (sample: AudioSample) => AudioSample {
  let currentGain = 1.0;

  return (sample: AudioSample): AudioSample => {
    const channels = sample.numberOfChannels;
    const frames = sample.numberOfFrames;
    const totalSamples = channels * frames;

    if (totalSamples === 0) return sample;

    const data = new Float32Array(totalSamples);

    for (let ch = 0; ch < channels; ch += 1) {
      sample.copyTo(data.subarray(ch * frames, (ch + 1) * frames), {
        planeIndex: ch,
        format: "f32-planar",
      });
    }

    let sumSquares = 0;
    let peak = 0;

    for (let i = 0; i < totalSamples; i += 1) {
      const value = data[i]!;
      sumSquares += value * value;
      const abs = Math.abs(value);

      if (abs > peak) peak = abs;
    }

    const rms = Math.sqrt(sumSquares / totalSamples);
    let desiredGain = currentGain;

    if (rms > SILENCE_FLOOR) {
      const rmsGain = TARGET_RMS / rms;
      const peakSafeGain = peak > 0 ? PEAK_CEILING / peak : MAX_GAIN;
      desiredGain = Math.min(MAX_GAIN, Math.max(MIN_GAIN, Math.min(rmsGain, peakSafeGain)));
    }

    const alpha = desiredGain < currentGain ? ATTACK_ALPHA : RELEASE_ALPHA;
    const nextGain = currentGain + (desiredGain - currentGain) * alpha;

    // Linearly ramp gain across the frame to avoid zipper artifacts at frame boundaries.
    const invFrames = 1 / frames;

    for (let f = 0; f < frames; f += 1) {
      const g = currentGain + (nextGain - currentGain) * (f * invFrames);

      for (let ch = 0; ch < channels; ch += 1) {
        const idx = ch * frames + f;
        const scaled = data[idx]! * g;
        data[idx] = Math.max(-PEAK_CEILING, Math.min(PEAK_CEILING, scaled));
      }
    }

    currentGain = nextGain;

    return new AudioSample({
      data,
      format: "f32-planar",
      numberOfChannels: channels,
      sampleRate: sample.sampleRate,
      timestamp: sample.timestamp,
    });
  };
}
