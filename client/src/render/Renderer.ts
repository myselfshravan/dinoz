import type { GameState } from '../state/GameState.ts';
import { SPRITES, loadSpriteSheet, type Sprite } from './sprites.ts';
import { difficultyTier } from '@dinoz/protocol';

/**
 * Renderer — pure presentation. It NEVER simulates, scores, or detects
 * collisions; it only draws authoritative snapshots, interpolating between the
 * two most recent ones (see alpha()/lerp) so motion is smooth regardless of the
 * server tick rate. If the server stops sending, interpolation saturates at 1 and
 * the last snapshot is held — no client-side physics.
 *
 * Art is the classic Chrome t-rex sprite sheet (see sprites.ts). The sheet loads
 * asynchronously; until it is ready — or if it fails to load — the renderer falls
 * back to the original procedural primitives, so the game always renders.
 */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cell = 40;
  private readonly groundY: number;
  private rafId = 0;
  private sheet: HTMLImageElement | null = null;
  private logicalWidth = 900;
  private logicalHeight = 280;
  // Jump height. The engine's `y` is binary (0=ground, 1=airborne); the authentic
  // short/long difference is air TIME (from the engine) plus, here, a taller PEAK
  // for a long jump. We lift by the interpolated `y` (so the rise/hold/fall always
  // agrees with the authoritative air time — no glitching) times a peak chosen
  // from the jump kind, learned from the driver's action stream. Cosmetic only.
  private activeJumpKind: 'short' | 'long' = 'short';
  private lastNotedKind: 'short' | 'long' = 'short';
  private airborneNow = false;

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
    this.setupHiDpi();
    void loadSpriteSheet().then((img) => {
      this.sheet = img;
    });
  }

  /** Scale the backing store for crisp rendering on HiDPI displays. */
  private setupHiDpi(): void {
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const { canvas } = this;
    const cssW = canvas.width;
    const cssH = canvas.height;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    this.ctx.scale(dpr, dpr);
    // Logical drawing keeps using cssW/cssH.
    this.logicalWidth = cssW;
    this.logicalHeight = cssH;
    this.ctx.imageSmoothingEnabled = false;
  }

  setTickRate(tickRateHz: number): void {
    if (tickRateHz > 0) this.tickIntervalMs = 1000 / tickRateHz;
  }

  /**
   * Learn the current jump kind from the driver's action stream (the human's own
   * key, or the LLM's relayed action). Lets the renderer draw a taller/longer arc
   * for a long jump vs a quick hop for a short one — and extend a hop into a float
   * mid-air (the "hold to float" mechanic), matching the engine's air time.
   */
  noteAction(action: string): void {
    if (action === 'JumpLong') {
      this.lastNotedKind = 'long';
      if (this.airborneNow) this.activeJumpKind = 'long'; // hold-to-float extend
    } else if (action === 'JumpShort') {
      this.lastNotedKind = 'short';
    }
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
    const { ctx, cell, groundY } = this;
    const W = this.logicalWidth;
    const H = this.logicalHeight;

    // Continuous world scroll (px), matched to obstacle motion (cell px / tick).
    const scroll = (curr.tick + a) * cell;
    // Day → night by difficulty tier, eased near the boundary for a gentle fade.
    const night = nightness(curr.score);

    this.paintSky(W, H, night);
    this.paintStars(W, H, night, scroll);
    this.paintGround(W, groundY, cell, scroll, night);

    // Night inverts the dark sprites to light so they read on the dark sky.
    if (night > 0.5) ctx.filter = 'invert(1)';

    // Clouds (slow parallax).
    this.paintClouds(W, scroll);

    // Player: lift by the interpolated y × a peak chosen from the jump kind, so a
    // long jump floats visibly higher (and, from the engine, longer) than a hop.
    const liftCells = this.jumpLift(prev.player.y, curr.player.y, a);
    this.drawDino(4 * cell, groundY, liftCells, curr.gameOver, liftCells > 0.05, now);

    // Obstacles: match by id and interpolate x for smooth motion.
    const prevById = new Map(prev.obstacles.map((o) => [o.id, o]));
    for (const o of curr.obstacles) {
      const before = prevById.get(o.id);
      const x = before ? lerp(before.x, o.x, a) : o.x;
      this.drawCactus(x * cell, groundY);
    }

    ctx.filter = 'none';

    this.paintHud(W, H, curr.score, curr.gameOver);
  }

  // ---- background layers ----------------------------------------------------

  private paintSky(W: number, H: number, night: number): void {
    const { ctx } = this;
    // Lerp a light day sky to a dark night sky.
    const top = mixColor([247, 247, 247], [23, 27, 35], night);
    const bottom = mixColor([255, 255, 255], [38, 44, 60], night);
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  private paintStars(W: number, H: number, night: number, scroll: number): void {
    if (night < 0.5 || this.sheet === null) return;
    const s = this.sheet;
    // A few slow stars in the upper sky at night.
    for (let i = 0; i < 5; i++) {
      const x = (i * 197 - scroll * 0.15) % (W + 40);
      const px = x < 0 ? x + W + 40 : x;
      this.blit(s, SPRITES.star, px, 24 + (i % 3) * 18, 1.4);
    }
  }

  private paintGround(W: number, groundY: number, cell: number, scroll: number, night: number): void {
    const { ctx } = this;
    if (this.sheet !== null) {
      const g = SPRITES.horizon;
      const scale = 1.4;
      const drawW = g.w * scale;
      const y = groundY + cell - g.h * scale + 2;
      let x = -((scroll * 1) % drawW);
      if (night > 0.5) ctx.filter = 'invert(1)';
      for (; x < W; x += drawW) this.blit(this.sheet, g, x, y, scale);
      ctx.filter = 'none';
      return;
    }
    // Fallback: a simple ground line.
    ctx.strokeStyle = night > 0.5 ? '#cfd3da' : '#535353';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, groundY + cell);
    ctx.lineTo(W, groundY + cell);
    ctx.stroke();
  }

  private paintClouds(W: number, scroll: number): void {
    if (this.sheet === null) return;
    for (let i = 0; i < 3; i++) {
      const period = W + 120;
      let x = (i * 320 - scroll * 0.25) % period;
      if (x < -80) x += period;
      this.blit(this.sheet, SPRITES.cloud, x, 30 + (i % 2) * 26, 1);
    }
  }

  // ---- entities -------------------------------------------------------------

  /**
   * Height (in cells) to lift the dino this frame. Timing comes straight from the
   * authoritative binary `y` (interpolated for smoothness), so the rise/hold/fall
   * always matches the engine's air time and can never collapse mid-jump. Only the
   * PEAK differs: a long jump is locked to a taller peak at takeoff (and a
   * hold-to-float extend can raise it mid-air via noteAction).
   */
  private jumpLift(prevY: number, currY: number, a: number): number {
    if (prevY === 0 && currY === 1) this.activeJumpKind = this.lastNotedKind; // takeoff: lock kind
    this.airborneNow = currY === 1;
    const peak = this.activeJumpKind === 'long' ? 1.6 : 1.0;
    return lerp(prevY, currY, a) * peak;
  }

  private drawDino(px: number, groundY: number, yUnits: number, dead: boolean, airborne: boolean, now: number): void {
    const cell = this.cell;
    const scale = 0.95;
    if (this.sheet === null) {
      this.drawDinoFallback(px, groundY - yUnits * cell, cell, dead);
      return;
    }
    let frame: Sprite;
    if (dead) frame = SPRITES.dinoDead;
    else if (airborne) frame = SPRITES.dinoJump;
    else frame = Math.floor(now / 90) % 2 === 0 ? SPRITES.dinoRun1 : SPRITES.dinoRun2;
    const h = frame.h * scale;
    const w = frame.w * scale;
    // Feet on the ground line; lift by yUnits.
    const y = groundY + cell - h - yUnits * cell;
    this.blit(this.sheet, frame, px + (cell - w) / 2, y, scale);
  }

  private drawCactus(x: number, groundY: number): void {
    const cell = this.cell;
    if (this.sheet === null) {
      this.drawCactusFallback(x, groundY, cell);
      return;
    }
    const s = SPRITES.cactusSmall;
    const scale = cell / s.h; // fill the cell height
    const w = s.w * scale;
    const h = s.h * scale;
    const y = groundY + cell - h;
    this.blit(this.sheet, s, x + (cell - w) / 2, y, scale);
  }

  private paintHud(W: number, H: number, score: number, gameOver: boolean): void {
    const { ctx } = this;
    ctx.fillStyle = '#535353';
    ctx.font = "bold 20px ui-monospace, 'SF Mono', Menlo, monospace";
    ctx.textAlign = 'right';
    ctx.fillText(`${String(score).padStart(5, '0')}`, W - 18, 32);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9aa0aa';
    ctx.font = "12px ui-monospace, Menlo, monospace";
    ctx.fillText(`LVL ${difficultyTier(score) + 1}`, 18, 30);

    if (gameOver) {
      ctx.fillStyle = 'rgba(0,0,0,0.04)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#535353';
      ctx.font = "bold 30px ui-monospace, Menlo, monospace";
      ctx.textAlign = 'center';
      ctx.fillText('G A M E   O V E R', W / 2, H / 2 - 8);
      ctx.font = '14px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#9aa0aa';
      ctx.fillText('press R to restart', W / 2, H / 2 + 18);
    }
  }

  /** Draw a sprite at (x,y) scaled uniformly. */
  private blit(img: HTMLImageElement, s: Sprite, x: number, y: number, scale: number): void {
    this.ctx.drawImage(img, s.x, s.y, s.w, s.h, x, y, s.w * scale, s.h * scale);
  }

  // ---- procedural fallbacks (used until/if the sheet loads) -----------------

  private drawDinoFallback(x: number, y: number, cell: number, dead: boolean): void {
    const { ctx } = this;
    ctx.fillStyle = dead ? '#a33' : '#535353';
    ctx.fillRect(x, y, cell, cell);
    ctx.fillRect(x + cell * 0.6, y - cell * 0.35, cell * 0.4, cell * 0.5);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x + cell * 0.82, y - cell * 0.22, cell * 0.1, cell * 0.1);
  }

  private drawCactusFallback(x: number, groundY: number, cell: number): void {
    const { ctx } = this;
    ctx.fillStyle = '#2e7d32';
    ctx.fillRect(x + cell * 0.35, groundY, cell * 0.3, cell);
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

/** Day→night factor in [0,1], flipping every few difficulty tiers with a fade. */
function nightness(score: number): number {
  const tier = difficultyTier(score);
  // Night on odd "eras" of 3 tiers each; ease over the tier boundary.
  const era = Math.floor(tier / 3);
  return era % 2 === 1 ? 1 : 0;
}

/** Mix two RGB colors, t in [0,1], returning a css rgb() string. */
function mixColor(a: [number, number, number], b: [number, number, number], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i]! - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
