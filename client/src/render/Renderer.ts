import type { GameState } from '../state/GameState.ts';

/**
 * Renderer — pure presentation. It NEVER simulates, scores, or detects
 * collisions; it only draws authoritative snapshots. To remove the per-tick
 * "teleport" stutter, it runs its own requestAnimationFrame loop and
 * interpolates between the two most recent server snapshots based on how much
 * wall-clock time has elapsed since the latest one arrived.
 *
 * If the server stops sending (game over / disconnect) the interpolation factor
 * simply saturates at 1 and the last snapshot is shown — no client-side physics.
 */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cell = 40;
  private readonly groundY: number;
  private rafId = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly state: GameState,
    /** Expected ms between ticks (1000 / tickRateHz). Updated once known. */
    private tickIntervalMs = 1000 / 20,
  ) {
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('Canvas 2D context is unavailable.');
    this.ctx = ctx;
    this.groundY = canvas.height - this.cell * 1.5;
  }

  /** Inform the renderer of the server's tick rate for accurate interpolation. */
  setTickRate(tickRateHz: number): void {
    if (tickRateHz > 0) this.tickIntervalMs = 1000 / tickRateHz;
  }

  start(): void {
    if (this.rafId !== 0) return;
    const loop = (now: number) => {
      this.draw(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /** Interpolation factor in [0,1] between previous and current snapshot. */
  private alpha(now: number): number {
    const elapsed = now - this.state.currentArrivedAtMs;
    const a = elapsed / this.tickIntervalMs;
    return a < 0 ? 0 : a > 1 ? 1 : a;
  }

  private draw(now: number): void {
    const prev = this.state.previous;
    const curr = this.state.current;
    const a = this.alpha(now);

    const { ctx, canvas, cell, groundY } = this;

    // Sky / background.
    ctx.fillStyle = '#f7f7f7';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Ground line.
    ctx.strokeStyle = '#535353';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, groundY + cell);
    ctx.lineTo(canvas.width, groundY + cell);
    ctx.stroke();

    // Player: interpolate y (0..1) between the two snapshots for a smooth arc.
    const playerYUnits = lerp(prev.player.y, curr.player.y, a);
    const px = 4 * cell;
    const py = groundY - playerYUnits * cell;
    this.drawDino(px, py, cell, curr.gameOver);

    // Obstacles: match by id across snapshots and interpolate x for smooth motion.
    const prevById = new Map(prev.obstacles.map((o) => [o.id, o]));
    for (const o of curr.obstacles) {
      const before = prevById.get(o.id);
      const x = before ? lerp(before.x, o.x, a) : o.x;
      this.drawCactus(x * cell, groundY, cell);
    }

    // HUD.
    ctx.fillStyle = '#535353';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Score  ${curr.score}`, 18, 34);

    if (curr.gameOver) {
      ctx.fillStyle = '#535353';
      ctx.font = 'bold 32px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('G A M E   O V E R', canvas.width / 2, canvas.height / 2 - 10);
      ctx.font = '16px system-ui, sans-serif';
      ctx.fillText('press R to restart', canvas.width / 2, canvas.height / 2 + 18);
    }
  }

  private drawDino(x: number, y: number, cell: number, dead: boolean): void {
    const { ctx } = this;
    ctx.fillStyle = dead ? '#a33' : '#535353';
    // Body
    ctx.fillRect(x, y, cell, cell);
    // Head bump
    ctx.fillRect(x + cell * 0.6, y - cell * 0.35, cell * 0.4, cell * 0.5);
    // Eye
    ctx.fillStyle = '#fff';
    ctx.fillRect(x + cell * 0.82, y - cell * 0.22, cell * 0.1, cell * 0.1);
  }

  private drawCactus(x: number, groundY: number, cell: number): void {
    const { ctx } = this;
    ctx.fillStyle = '#2e7d32';
    // Trunk
    ctx.fillRect(x + cell * 0.35, groundY, cell * 0.3, cell);
    // Arms
    ctx.fillRect(x + cell * 0.1, groundY + cell * 0.25, cell * 0.25, cell * 0.12);
    ctx.fillRect(x + cell * 0.1, groundY + cell * 0.1, cell * 0.12, cell * 0.3);
    ctx.fillRect(x + cell * 0.65, groundY + cell * 0.35, cell * 0.25, cell * 0.12);
    ctx.fillRect(x + cell * 0.78, groundY + cell * 0.2, cell * 0.12, cell * 0.3);
  }
}

/** Linear interpolation. */
function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}
