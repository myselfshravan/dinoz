import type { Snapshot } from '@dinoz/protocol';

export class Renderer {
  private readonly context: CanvasRenderingContext2D;
  private readonly cell = 30;
  private readonly groundY: number;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('Canvas 2D context is unavailable.');
    this.context = context;
    this.groundY = canvas.height - this.cell * 2;
  }

  render(snapshot: Snapshot): void {
    const { context, canvas, cell, groundY } = this;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#27251f';
    context.fillRect(0, groundY + cell, canvas.width, 3);

    context.fillStyle = '#255d3b';
    const playerY = groundY - snapshot.player.y * cell;
    context.fillRect(4 * cell, playerY, cell, cell);
    context.fillRect(4 * cell + cell * 0.65, playerY - cell * 0.35, cell * 0.35, cell * 0.5);

    for (const obstacle of snapshot.obstacles) {
      context.fillStyle = obstacle.type === 'bird' ? '#6c4a2e' : '#437a2d';
      context.fillRect(obstacle.x * cell, groundY - (obstacle.type === 'bird' ? cell : 0), cell, cell);
    }

    context.fillStyle = '#27251f';
    context.font = 'bold 20px system-ui';
    context.fillText(`Score: ${snapshot.score}`, 18, 30);
    context.fillText(`Tick: ${snapshot.tick}`, 18, 58);
  }
}
