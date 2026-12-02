/**
 * Gentle Web Audio API music-box synthesizer used as a built-in fallback
 * when no audio file is present at `config.musicUrl`.
 */

type NoteEvent = {
  /** Offset from loop start in beats */
  beat: number;
  /** MIDI note number */
  midi: number;
  /** Duration in beats */
  dur: number;
  /** 'melody' (music-box chime) or 'pad' (warm bass/harmony) */
  voice: "melody" | "pad";
};

const BPM = 88;
const BEAT_SEC = 60 / BPM;
const LOOP_BEATS = 26;

// "Happy Birthday" in F major with gentle supporting harmony
const SCORE: NoteEvent[] = [
  // Phrase 1: Happy birthday to you (F)
  { beat: 0, midi: 60, dur: 0.5, voice: "melody" }, // C4
  { beat: 0.5, midi: 60, dur: 0.5, voice: "melody" }, // C4
  { beat: 1, midi: 62, dur: 1, voice: "melody" }, // D4
  { beat: 1, midi: 53, dur: 3, voice: "pad" }, // F3
  { beat: 2, midi: 60, dur: 1, voice: "melody" }, // C4
  { beat: 3, midi: 65, dur: 1, voice: "melody" }, // F4
  { beat: 4, midi: 64, dur: 2, voice: "melody" }, // E4
  { beat: 4, midi: 48, dur: 2, voice: "pad" }, // C3

  // Phrase 2: Happy birthday to you (C -> F)
  { beat: 6, midi: 60, dur: 0.5, voice: "melody" }, // C4
  { beat: 6.5, midi: 60, dur: 0.5, voice: "melody" }, // C4
  { beat: 7, midi: 62, dur: 1, voice: "melody" }, // D4
  { beat: 7, midi: 48, dur: 3, voice: "pad" }, // C3
  { beat: 8, midi: 60, dur: 1, voice: "melody" }, // C4
  { beat: 9, midi: 67, dur: 1, voice: "melody" }, // G4
  { beat: 10, midi: 65, dur: 2, voice: "melody" }, // F4
  { beat: 10, midi: 53, dur: 2, voice: "pad" }, // F3

  // Phrase 3: Happy birthday dear SK (F -> Bb)
  { beat: 12, midi: 60, dur: 0.5, voice: "melody" }, // C4
  { beat: 12.5, midi: 60, dur: 0.5, voice: "melody" }, // C4
  { beat: 13, midi: 72, dur: 1, voice: "melody" }, // C5
  { beat: 13, midi: 53, dur: 3, voice: "pad" }, // F3
  { beat: 14, midi: 69, dur: 1, voice: "melody" }, // A4
  { beat: 15, midi: 65, dur: 1, voice: "melody" }, // F4
  { beat: 16, midi: 64, dur: 1, voice: "melody" }, // E4
  { beat: 16, midi: 50, dur: 3, voice: "pad" }, // D3
  { beat: 17, midi: 62, dur: 2, voice: "melody" }, // D4

  // Phrase 4: Happy birthday to you (Bb -> C -> F)
  { beat: 19, midi: 70, dur: 0.5, voice: "melody" }, // Bb4
  { beat: 19.5, midi: 70, dur: 0.5, voice: "melody" }, // Bb4
  { beat: 20, midi: 69, dur: 1, voice: "melody" }, // A4
  { beat: 20, midi: 58, dur: 2, voice: "pad" }, // Bb3
  { beat: 21, midi: 65, dur: 1, voice: "melody" }, // F4
  { beat: 22, midi: 67, dur: 1, voice: "melody" }, // G4
  { beat: 22, midi: 48, dur: 1, voice: "pad" }, // C3
  { beat: 23, midi: 65, dur: 2.5, voice: "melody" }, // F4
  { beat: 23, midi: 53, dur: 2.5, voice: "pad" }, // F3
];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class MusicBoxPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timers: number[] = [];
  private activeOscillators = new Set<OscillatorNode>();
  private playing = false;

  isPlaying(): boolean {
    return this.playing;
  }

  async start(): Promise<void> {
    if (this.playing) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error("Web Audio API is not supported in this browser.");
    }

    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    const master = this.ctx.createGain();
    master.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(0.24, this.ctx.currentTime + 0.15);
    master.connect(this.ctx.destination);
    this.master = master;

    this.playing = true;
    this.scheduleLoop();
  }

  stop(): void {
    this.playing = false;
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers = [];

    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      try {
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(Math.max(this.master.gain.value, 0.0001), now);
        this.master.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      } catch {
        // Ignore if context is already closing
      }
    }

    const stopAt = (this.ctx?.currentTime ?? 0) + 0.09;
    for (const osc of this.activeOscillators) {
      try {
        osc.stop(stopAt);
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    this.activeOscillators.clear();
  }

  private scheduleLoop(): void {
    if (!this.playing || !this.ctx || !this.master) return;

    const loopStart = this.ctx.currentTime + 0.05;
    for (const note of SCORE) {
      const when = loopStart + note.beat * BEAT_SEC;
      const dur = note.dur * BEAT_SEC;
      if (note.voice === "melody") {
        this.playChime(when, midiToFreq(note.midi), dur);
      } else {
        this.playPad(when, midiToFreq(note.midi), dur);
      }
    }

    const nextLoopMs = LOOP_BEATS * BEAT_SEC * 1000;
    const timer = window.setTimeout(() => {
      if (this.playing) this.scheduleLoop();
    }, nextLoopMs);
    this.timers.push(timer);
  }

  private playChime(when: number, freq: number, dur: number): void {
    if (!this.ctx || !this.master) return;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const harmonicGain = this.ctx.createGain();

    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, when);

    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 2, when);
    harmonicGain.gain.setValueAtTime(0.14, when);

    const decay = Math.max(dur * 1.4, 0.9);
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(0.55, when + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, when + decay);

    osc1.connect(env);
    osc2.connect(harmonicGain);
    harmonicGain.connect(env);
    env.connect(this.master);

    this.trackOscillator(osc1, when, when + decay + 0.05);
    this.trackOscillator(osc2, when, when + decay + 0.05);
  }

  private playPad(when: number, freq: number, dur: number): void {
    if (!this.ctx || !this.master) return;

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, when);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(520, when);

    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(0.22, when + 0.12);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.15);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.master);

    this.trackOscillator(osc, when, when + dur + 0.2);
  }

  private trackOscillator(osc: OscillatorNode, start: number, stop: number): void {
    this.activeOscillators.add(osc);
    osc.onended = () => {
      this.activeOscillators.delete(osc);
    };
    osc.start(start);
    osc.stop(stop);
  }
}
