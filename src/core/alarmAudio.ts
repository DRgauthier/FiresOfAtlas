/**
 * Procedural Web Audio bridge alarm, combat impact, and station refit audio engine.
 * Strictly guarded so headless / restricted audio contexts never throw.
 */
export class BridgeAlarmAudio {
  private ctx: AudioContext | null = null;
  private activeNodes: Array<{ osc: OscillatorNode; gain: GainNode }> = [];
  private lastShieldHitAt = 0;
  private lastHullHitAt = 0;

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private trackOsc(osc: OscillatorNode, gain: GainNode): void {
    const pair = { osc, gain };
    this.activeNodes.push(pair);
    osc.onended = () => {
      const idx = this.activeNodes.indexOf(pair);
      if (idx >= 0) this.activeNodes.splice(idx, 1);
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
  }

  public playShieldImpact(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastShieldHitAt < 110) return;
    this.lastShieldHitAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(54, now + 0.16);
      gain.gain.setValueAtTime(0.032, now);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      this.trackOsc(osc, gain);
      osc.start(now);
      osc.stop(now + 0.19);
    } catch {
      // Ignore
    }
  }

  public playHullImpact(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHullHitAt < 130) return;
    this.lastHullHitAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.28);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.0007, now + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      this.trackOsc(osc, gain);
      osc.start(now);
      osc.stop(now + 0.31);
    } catch {
      // Ignore
    }
  }

  /**
   * Bridge Red Alert klaxon triggered when carrier shields collapse.
   */
  public playShieldCollapseKlaxon(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const start = now + i * 0.44;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(620, start);
        osc.frequency.linearRampToValueAtTime(430, start + 0.32);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.048, start + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.36);
        osc.connect(gain);
        gain.connect(ctx.destination);
        this.trackOsc(osc, gain);
        osc.start(start);
        osc.stop(start + 0.38);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Catastrophic hull rupture & bridge power blackout sequence audio.
   */
  public playCatastrophicFailure(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      this.stopAll();
      const now = ctx.currentTime;

      // Rapid structural alarm pulses
      for (let i = 0; i < 5; i++) {
        const start = now + i * 0.48;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(i % 2 === 0 ? 780 : 520, start);
        osc.frequency.linearRampToValueAtTime(340, start + 0.34);
        gain.gain.setValueAtTime(0.042, start);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.38);
        osc.connect(gain);
        gain.connect(ctx.destination);
        this.trackOsc(osc, gain);
        osc.start(start);
        osc.stop(start + 0.4);
      }

      // Deep reactor / hull collapse rumble sweep
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sawtooth';
      sub.frequency.setValueAtTime(92, now);
      sub.frequency.exponentialRampToValueAtTime(22, now + 3.2);
      subGain.gain.setValueAtTime(0.06, now);
      subGain.gain.linearRampToValueAtTime(0.09, now + 2.1);
      subGain.gain.exponentialRampToValueAtTime(0.0005, now + 3.4);
      sub.connect(subGain);
      subGain.connect(ctx.destination);
      this.trackOsc(sub, subGain);
      sub.start(now);
      sub.stop(now + 3.5);
    } catch {
      // Ignore
    }
  }

  public playStationDockChime(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const notes = [392.0, 523.25, 659.25];
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.09;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.032, start);
        gain.gain.exponentialRampToValueAtTime(0.0005, start + 0.38);
        osc.connect(gain);
        gain.connect(ctx.destination);
        this.trackOsc(osc, gain);
        osc.start(start);
        osc.stop(start + 0.4);
      });
    } catch {
      // Ignore
    }
  }

  public playRefitConfirm(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.16);
      gain.gain.setValueAtTime(0.036, now);
      gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      this.trackOsc(osc, gain);
      osc.start(now);
      osc.stop(now + 0.24);
    } catch {
      // Ignore
    }
  }

  public stopAll(): void {
    for (let i = this.activeNodes.length - 1; i >= 0; i--) {
      const { osc, gain } = this.activeNodes[i];
      try {
        osc.stop();
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeNodes.length = 0;
  }
}
