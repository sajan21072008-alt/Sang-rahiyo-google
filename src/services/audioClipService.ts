import { Mp3Encoder } from '@breezystack/lamejs';
import { MAX_CLIP_DATA_URL } from '../lib/validation';

export interface DecodedAudioInfo {
  audioBuffer: AudioBuffer;
  durationSec: number;
  peaks: number[];
}

function getAudioContextCtor(): typeof AudioContext {
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = win.AudioContext || win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Audio processing is not supported in this browser.');
  }
  return Ctor;
}

export async function decodeAudioFile(file: File): Promise<DecodedAudioInfo> {
  if (!file.type.startsWith('audio/') && !/\.(mp3|m4a|wav|ogg|aac|flac|webm)$/i.test(file.name)) {
    throw new Error('Please choose an audio file (MP3, M4A, WAV, or OGG).');
  }
  if (file.size > 35 * 1024 * 1024) {
    throw new Error('Audio file is too large (max 35 MB).');
  }

  const arrayBuffer = await file.arrayBuffer();
  const Ctor = getAudioContextCtor();
  const ctx = new Ctor();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const durationSec = audioBuffer.duration;
    if (!Number.isFinite(durationSec) || durationSec < 1) {
      throw new Error('Audio track is too short to clip.');
    }

    const barCount = 56;
    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
    const peaks: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let maxAmp = 0;
      const step = Math.max(1, Math.floor((end - start) / 120));
      for (let j = start; j < end; j += step) {
        const v = Math.abs(channelData[j]);
        if (v > maxAmp) maxAmp = v;
      }
      peaks.push(Math.min(1, Math.max(0.12, maxAmp)));
    }

    return { audioBuffer, durationSec, peaks };
  } finally {
    void ctx.close().catch(() => {});
  }
}

function floatToInt16(floatSamples: Float32Array): Int16Array {
  const out = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function uint8ChunksToBase64(chunks: Uint8Array[]): string {
  let totalLen = 0;
  for (const chunk of chunks) {
    totalLen += chunk.length;
  }
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < merged.length; i += sliceSize) {
    const sub = merged.subarray(i, Math.min(merged.length, i + sliceSize));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function resampleMonoSlice(
  source: AudioBuffer,
  startSec: number,
  durationSec: number,
  targetSampleRate: number,
): Promise<Float32Array> {
  const frameCount = Math.max(1, Math.ceil(durationSec * targetSampleRate));
  const offline = new OfflineAudioContext(1, frameCount, targetSampleRate);
  const bufferSource = offline.createBufferSource();
  bufferSource.buffer = source;
  bufferSource.connect(offline.destination);
  bufferSource.start(0, startSec, durationSec);
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

function encodeSamplesToMp3DataUrl(
  samples: Float32Array,
  sampleRate: number,
  kbps: number,
): string {
  const pcm = floatToInt16(samples);
  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const mp3Chunks: Uint8Array[] = [];
  const blockSize = 1152;

  for (let i = 0; i < pcm.length; i += blockSize) {
    const chunk = pcm.subarray(i, Math.min(pcm.length, i + blockSize));
    const encoded = encoder.encodeBuffer(chunk);
    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }
  }
  const tail = encoder.flush();
  if (tail.length > 0) {
    mp3Chunks.push(new Uint8Array(tail));
  }

  const base64 = uint8ChunksToBase64(mp3Chunks);
  return `data:audio/mpeg;base64,${base64}`;
}

export async function encodeAudioSliceToMp3DataUrl(
  source: AudioBuffer,
  startSec: number,
  endSec: number,
): Promise<{ audioDataUrl: string; durationSec: number }> {
  const safeStart = Math.max(0, Math.min(source.duration - 0.5, startSec));
  const rawDuration = Math.max(1, Math.min(30, endSec - safeStart, source.duration - safeStart));
  const targetSampleRate = 22050;

  const monoSamples = await resampleMonoSlice(source, safeStart, rawDuration, targetSampleRate);

  let dataUrl = encodeSamplesToMp3DataUrl(monoSamples, targetSampleRate, 64);
  if (dataUrl.length > MAX_CLIP_DATA_URL) {
    dataUrl = encodeSamplesToMp3DataUrl(monoSamples, targetSampleRate, 48);
  }
  if (dataUrl.length > MAX_CLIP_DATA_URL) {
    dataUrl = encodeSamplesToMp3DataUrl(monoSamples, targetSampleRate, 32);
  }
  if (dataUrl.length > MAX_CLIP_DATA_URL) {
    throw new Error('Clip is too large to save. Try selecting a slightly shorter clip.');
  }

  return {
    audioDataUrl: dataUrl,
    durationSec: Number(rawDuration.toFixed(2)),
  };
}
