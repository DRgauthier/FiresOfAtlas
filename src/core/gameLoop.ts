import type { Updatable } from './types';

export class GameLoop {
  private readonly systems: Updatable[] = [];
  private readonly renderFn: () => void;
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;

  constructor(renderFn: () => void) {
    this.renderFn = renderFn;
  }

  public addSystem(system: Updatable): void {
    this.systems.push(system);
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const tick = (now: number): void => {
      this.rafId = requestAnimationFrame(tick);
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      // Clamp delta so tab-switching never explodes physics/projectiles
      const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
      this.elapsed += dt;

      for (const system of this.systems) {
        system.update(dt, this.elapsed);
      }
      this.renderFn();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
