/**
 * Web Audio preview playback engine and deterministic offline renderer
 * supporting mixed mono/stereo clips, mixed sample rates, per-clip gain,
 * fade-in/out curves, and automatic equal-power overlap crossfades.
 */

import {
  TimelineClip,
  TimelineSourceClip,
  clipDuration,
  clipEnd,
  computeOverlaps,
  timelineDuration,
} from "./timelineModel";

export interface RenderedTimelineAudio {
  sampleRate: number;
  channels: Float32Array[];
  durationS: number;
}

/**
 * Cubic Hermite (Catmull-Rom) sample interpolation for clean sample-rate conversion.
 */
function sampleCubic(channel: Float32Array, exactIndex: number): number {
  const len = channel.length;
  if (len === 0) return 0;
  const i1 = Math.floor(exactIndex);
  if (i1 < 0 || i1 >= len) return 0;
  const frac = exactIndex - i1;
  if (frac < 1e-7) return channel[i1];

  const i0 = i1 > 0 ? i1 - 1 : 0;
  const i2 = i1 + 1 < len ? i1 + 1 : len - 1;
  const i3 = i1 + 2 < len ? i1 + 2 : len - 1;

  const y0 = channel[i0];
  const y1 = channel[i1];
  const y2 = channel[i2];
  const y3 = channel[i3];

  const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
  const a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
  const a2 = -0.5 * y0 + 0.5 * y2;
  const a3 = y1;

  return ((a0 * frac + a1) * frac + a2) * frac + a3;
}

/**
 * Soft-knee safety limiter above 0.95 so overlapping crossfades never clip harshly.
 */
function softLimit(sample: number): number {
  const absVal = Math.abs(sample);
  if (absVal <= 0.95) return sample;
  const sign = sample < 0 ? -1 : 1;
  const excess = (absVal - 0.95) / 0.05;
  return sign * (0.95 + 0.049 * Math.tanh(excess));
}

/**
 * Renders the full timeline offline to planar Float32Array[] channels at the
 * highest sample rate among active clips, cleanly upmixing mono clips when stereo
 * clips are present and applying equal-power overlap crossfades.
 */
export function renderTimelineOffline(
  clips: readonly TimelineClip[],
  sourcesMap: ReadonlyMap<string, TimelineSourceClip>
): RenderedTimelineAudio {
  const activeClips = clips.filter((c) => !c.muted && sourcesMap.has(c.sourceId));
  if (activeClips.length === 0) {
    return {
      sampleRate: 48000,
      channels: [new Float32Array(0), new Float32Array(0)],
      durationS: 0,
    };
  }

  let targetSampleRate = 0;
  let targetChannelCount = 1;
  for (let i = 0; i < activeClips.length; i += 1) {
    const src = sourcesMap.get(activeClips[i].sourceId);
    if (!src) continue;
    if (src.sampleRate > targetSampleRate) targetSampleRate = src.sampleRate;
    if (src.channels.length >= 2) targetChannelCount = 2;
  }
  if (targetSampleRate <= 0) targetSampleRate = 48000;

  const totalDurationS = timelineDuration(activeClips);
  const totalSamples = Math.max(1, Math.ceil(totalDurationS * targetSampleRate));
  const outChannels: Float32Array[] = [];
  for (let ch = 0; ch < targetChannelCount; ch += 1) {
    outChannels.push(new Float32Array(totalSamples));
  }

  const overlaps = computeOverlaps(activeClips);
  const halfPi = Math.PI * 0.5;

  for (let ci = 0; ci < activeClips.length; ci += 1) {
    const clip = activeClips[ci];
    const src = sourcesMap.get(clip.sourceId);
    if (!src || src.channels.length === 0) continue;

    const clipDurS = clipDuration(clip);
    const startSample = Math.max(0, Math.round(clip.trackStartS * targetSampleRate));
    const endSample = Math.min(
      totalSamples,
      Math.round(clipEnd(clip) * targetSampleRate)
    );
    if (endSample <= startSample) continue;

    const linearGain = Math.pow(10, clip.gainDb / 20);
    const ratio = src.sampleRate / targetSampleRate;
    const srcInSamples = clip.sourceInS * src.sampleRate;

    // Collect overlaps involving this clip for equal-power crossfades
    const outgoingOverlaps = overlaps.filter((o) => o.leftClipId === clip.id);
    const incomingOverlaps = overlaps.filter((o) => o.rightClipId === clip.id);

    for (let s = startSample; s < endSample; s += 1) {
      const timelineTimeS = s / targetSampleRate;
      const localTimeS = timelineTimeS - clip.trackStartS;
      const timeFromEndS = clipDurS - localTimeS;

      let env = linearGain;

      // Apply clip fade-in (cosine / equal-power)
      if (clip.fadeInS > 1e-5 && localTimeS < clip.fadeInS) {
        const t = Math.max(0, Math.min(1, localTimeS / clip.fadeInS));
        env *= Math.sin(t * halfPi);
      }

      // Apply clip fade-out (cosine / equal-power)
      if (clip.fadeOutS > 1e-5 && timeFromEndS < clip.fadeOutS) {
        const t = Math.max(0, Math.min(1, timeFromEndS / clip.fadeOutS));
        env *= Math.sin(t * halfPi);
      }

      // Equal-power crossfade on outgoing overlaps
      for (let oi = 0; oi < outgoingOverlaps.length; oi += 1) {
        const ov = outgoingOverlaps[oi];
        if (timelineTimeS >= ov.startS && timelineTimeS <= ov.endS && ov.durationS > 1e-5) {
          const t = (timelineTimeS - ov.startS) / ov.durationS;
          env *= Math.cos(t * halfPi);
        }
      }

      // Equal-power crossfade on incoming overlaps
      for (let ii = 0; ii < incomingOverlaps.length; ii += 1) {
        const ov = incomingOverlaps[ii];
        if (timelineTimeS >= ov.startS && timelineTimeS <= ov.endS && ov.durationS > 1e-5) {
          const t = (timelineTimeS - ov.startS) / ov.durationS;
          env *= Math.sin(t * halfPi);
        }
      }

      const srcPos = srcInSamples + (s - startSample) * ratio;

      for (let ch = 0; ch < targetChannelCount; ch += 1) {
        const srcCh = src.channels[Math.min(ch, src.channels.length - 1)];
        const val =
          src.sampleRate === targetSampleRate
            ? srcCh[Math.min(srcCh.length - 1, Math.max(0, Math.round(srcPos)))]
            : sampleCubic(srcCh, srcPos);
        outChannels[ch][s] += val * env;
      }
    }
  }

  // Apply gentle safety limiter so summed overlaps never clip digitally
  for (let ch = 0; ch < targetChannelCount; ch += 1) {
    const buf = outChannels[ch];
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = softLimit(buf[i]);
    }
  }

  return {
    sampleRate: targetSampleRate,
    channels: outChannels,
    durationS: totalSamples / targetSampleRate,
  };
}

/**
 * Decodes a user-dropped or file-picker local audio File into a TimelineSourceClip.
 */
export async function decodeAudioFileToSourceClip(
  file: File,
  existingCtx?: AudioContext | null
): Promise<TimelineSourceClip> {
  const arrayBuffer = await file.arrayBuffer();
  const ownsCtx = !existingCtx;
  const ctx = existingCtx ?? new AudioContext();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
      channels.push(new Float32Array(audioBuffer.getChannelData(ch)));
    }
    const cleanName = file.name.replace(/\.[^/.]+$/, "") || file.name;
    return {
      id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      sampleRate: audioBuffer.sampleRate,
      channels,
      durationS: audioBuffer.duration,
    };
  } finally {
    if (ownsCtx) {
      void ctx.close();
    }
  }
}

/**
 * Sample-accurate Web Audio preview player for the timeline.
 */
export class TimelineAudioPlayer {
  private ctx: AudioContext | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private rafId: number | null = null;
  private isPlaying = false;
  private playbackStartCtxTime = 0;
  private playbackStartOffsetS = 0;
  private totalDurationS = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioContext();
    }
    return this.ctx;
  }

  public getContext(): AudioContext {
    return this.ensureContext();
  }

  public get playing(): boolean {
    return this.isPlaying;
  }

  public async play(
    clips: readonly TimelineClip[],
    sourcesMap: ReadonlyMap<string, TimelineSourceClip>,
    startS: number,
    onTimeUpdate: (timeS: number) => void,
    onEnded: () => void
  ): Promise<void> {
    this.stop();

    const rendered = renderTimelineOffline(clips, sourcesMap);
    if (rendered.durationS <= 0 || rendered.channels[0].length === 0) {
      onEnded();
      return;
    }

    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const clampedStart = startS >= rendered.durationS - 0.01 ? 0 : Math.max(0, startS);
    const buffer = ctx.createBuffer(
      rendered.channels.length,
      rendered.channels[0].length,
      rendered.sampleRate
    );
    for (let ch = 0; ch < rendered.channels.length; ch += 1) {
      buffer.copyToChannel(rendered.channels[ch], ch);
    }

    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);

    this.sourceNode = node;
    this.isPlaying = true;
    this.playbackStartOffsetS = clampedStart;
    this.playbackStartCtxTime = ctx.currentTime;
    this.totalDurationS = rendered.durationS;

    node.onended = () => {
      if (this.sourceNode === node) {
        this.isPlaying = false;
        this.sourceNode = null;
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        onTimeUpdate(this.totalDurationS);
        onEnded();
      }
    };

    node.start(0, clampedStart);

    const tick = (): void => {
      if (!this.isPlaying || !this.ctx) return;
      const elapsed = this.ctx.currentTime - this.playbackStartCtxTime;
      const currentS = Math.min(this.totalDurationS, this.playbackStartOffsetS + elapsed);
      onTimeUpdate(currentS);
      if (this.isPlaying) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.sourceNode) {
      this.sourceNode.onended = null;
      try {
        this.sourceNode.stop();
      } catch {
        // Already stopped
      }
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
  }

  public dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}
