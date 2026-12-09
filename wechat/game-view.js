'use strict';

const PAPER = '#eee9de';
const INK = '#292e2b';
const MUTED = '#565d54';
const TEAL = '#006f68';
const CORAL = '#b84331';
const TEAM = [TEAL, CORAL];
function rounded(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function box(ctx, x, y, w, h, r, color) {
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function label(ctx, value, x, y, size, color = INK, weight = 500, align = 'left') {
  ctx.font = weight + ' ' + size + 'px system-ui, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function dot(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function line(ctx, x1, y1, x2, y2, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function createInkLayer(createCanvas, world) {
  if (!createCanvas) return null;
  try {
    const ratio = 0.35;
    const width = Math.round(world.width * ratio);
    const height = Math.round(world.height * ratio);
    const canvas = createCanvas();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(width, height);
    const density = [new Uint16Array(width * height), new Uint16Array(width * height)];
    const kernel = [];
    const radius = 3;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const distance = Math.hypot(dx, dy);
        if (distance <= radius) {
          kernel.push({ dx, dy, amount: Math.round(102 * (1 - distance / (radius + 0.25)) ** 2) });
        }
      }
    }
    return { canvas, ctx, image, density, width, height, ratio, kernel };
  } catch (error) {
    // The same game can render as individual droplets on older Canvas runtimes.
    return null;
  }
}

function drawInk(ctx, layer, world, particles) {
  if (layer) {
    const { width, height, ratio, density, kernel, image } = layer;
    density[0].fill(0);
    density[1].fill(0);
    for (const particle of particles) {
      const x = Math.round(particle.x * ratio);
      const y = Math.round(particle.y * ratio);
      const ink = density[particle.team];
      for (const sample of kernel) {
        const px = x + sample.dx;
        const py = y + sample.dy;
        if (px >= 0 && px < width && py >= 0 && py < height) {
          ink[py * width + px] += sample.amount;
        }
      }
    }

    const pixels = image.data;
    for (let i = 0, offset = 0; i < density[0].length; i++, offset += 4) {
      const teal = density[0][i];
      const coral = density[1][i];
      const amount = Math.max(teal, coral);
      if (amount < 25) {
        pixels[offset + 3] = 0;
        continue;
      }
      const edge = Math.min(1, Math.max(0, (116 - amount) / 75));
      const shade = Math.min(26, Math.max(0, (amount - 125) / 19));
      if (teal >= coral) {
        pixels[offset] = 10 + 40 * edge;
        pixels[offset + 1] = 142 + 30 * edge - shade;
        pixels[offset + 2] = 126 + 39 * edge - shade;
      } else {
        pixels[offset] = 229 + 10 * edge - shade;
        pixels[offset + 1] = 99 + 48 * edge - shade;
        pixels[offset + 2] = 69 + 55 * edge;
      }
      pixels[offset + 3] = Math.min(245, (amount - 25) * 4);
    }
    layer.ctx.putImageData(image, 0, 0);
    ctx.drawImage(layer.canvas, 0, 0, world.width, world.height);
  }

  for (let team = 0; team < TEAM.length; team++) {
    ctx.beginPath();
    const radius = layer ? 1.15 : 2.75;
    for (let i = 0; i < particles.length; i++) {
      const particle = particles[i];
      if (particle.team === team && (!layer || i % 8 === 0)) {
        ctx.moveTo(particle.x + radius, particle.y);
        ctx.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
      }
    }
    ctx.fillStyle = layer ? ['#c6f2dbad', '#fff1ceab'][team] : TEAM[team];
    ctx.fill();
  }
}

function drawGate(ctx, gate) {
  if (!gate.open) return;
  line(ctx, gate.x + 2, gate.y + gate.h / 2, gate.x + gate.w - 2,
    gate.y + gate.h / 2, '#7aaa98', 1);
  for (let x = gate.x + 7; x < gate.x + gate.w; x += 8) {
    line(ctx, x, gate.y + 4, x, gate.y + 8, '#87ad9e');
    line(ctx, x, gate.y + gate.h - 8, x, gate.y + gate.h - 4, '#87ad9e');
  }
}

function drawObstacle(ctx, obstacle) {
  const { x, y, w, h, gate } = obstacle;
  box(ctx, x, y + 2, w, h, 3, '#332d2d38');
  box(ctx, x, y, w, h, 3, gate ? '#aa613f' : '#7c857c');
  box(ctx, x + 1, y + 1, w - 2, h - 4, 2, gate ? '#cf9570' : '#a4aca0');
  if (gate) {
    ctx.save();
    rounded(ctx, x + 2, y + 2, w - 4, h - 5, 2);
    ctx.clip();
    for (let at = x - h; at < x + w; at += 7) {
      line(ctx, at, y + h, at + h, y, '#a86747', 2);
    }
    ctx.restore();
  } else if (w >= 18 && h >= 11) {
    dot(ctx, x + 5, y + h / 2 - 1, 1.3, '#68756e');
    dot(ctx, x + w - 5, y + h / 2 - 1, 1.3, '#68756e');
  }
}

function drawPump(ctx, pump, elapsed, index) {
  const { x, y, r, owner, capture } = pump;
  const color = TEAM[owner] || '#64736b';
  const pulse = 0.5 + 0.5 * Math.sin(elapsed * 4 + index * Math.PI);
  dot(ctx, x, y, r + pulse * 2.5, owner === 0 ? '#c3e8d4' : owner === 1 ? '#f4d6c8' : '#e8e8dc');
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  if (Math.abs(capture) > 0.01) {
    ctx.beginPath();
    ctx.arc(x, y, r + 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.abs(capture));
    ctx.strokeStyle = capture > 0 ? TEAL : CORAL;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  dot(ctx, x, y, Math.min(11, r * 0.44), '#f8f6eb');
  line(ctx, x - 4, y, x + 4, y, color, 1.45);
  line(ctx, x, y - 4, x, y + 4, color, 1.45);
}

function drawTarget(ctx, target, pulling) {
  ctx.beginPath();
  ctx.arc(target.x, target.y, pulling ? 13 : 10, 0, Math.PI * 2);
  ctx.strokeStyle = '#f3fbec';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = TEAL;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  dot(ctx, target.x, target.y, 2.5, TEAL);
}

function drawArena(ctx, battle, world, layer, elapsed, mode, hasTarget, pulling) {
  const { width, height } = world;
  ctx.save();

  box(ctx, -1, -1, width + 2, height + 3, 16, '#a5aaa0');
  rounded(ctx, 0, 0, width, height, 15);
  ctx.clip();
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#f4e7d9');
  gradient.addColorStop(0.46, '#f5f2e7');
  gradient.addColorStop(1, '#e1eadd');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.beginPath();
  for (let x = 12; x < width; x += 16) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = 12; y < height; y += 16) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.lineWidth = 0.55;
  ctx.strokeStyle = '#64706829';
  ctx.stroke();


  for (const gate of battle.gates || []) drawGate(ctx, gate);
  battle.pumps.forEach((pump, index) => drawPump(ctx, pump, elapsed, index));
  drawInk(ctx, layer, world, battle.particles);
  for (const obstacle of battle.obstacles) drawObstacle(ctx, obstacle);
  if (battle.crystal && !battle.crystal.taken) {
    const {x,y}=battle.crystal;
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
    ctx.fillStyle='#397f9a';ctx.fillRect(-8,-8,16,16);ctx.strokeStyle='#e9fdff';ctx.strokeRect(-5,-5,10,10);ctx.restore();
  }
  for (const pump of battle.pumps) {
    if (pump.active || pump.done) label(ctx, pump.done ? '✓' : '目标', pump.x, pump.y-pump.r-7, 10, '#864e26', 700, 'center');
  }
  if (battle.reinforcement?.active) label(ctx,'援军',battle.reinforcement.x,battle.reinforcement.y,12,CORAL,700,'center');
  if (battle.trial?.draw) {
    ctx.save();
    battle.trial.draw(ctx, {rotated:false,reducedMotion:false,time:elapsed,artTime:elapsed}, true, (x,y,value)=>{
      ctx.save();ctx.font='600 10px sans-serif';const w=ctx.measureText(value).width+8;
      ctx.fillStyle='rgba(248,246,235,.91)';ctx.fillRect(x-w/2,y-7,w,14);label(ctx,value,x,y,10,INK,600,'center');ctx.restore();
    });
    ctx.restore();
  }
  if (mode === 'play' && hasTarget) for (const target of battle.targets) drawTarget(ctx,target,pulling);
  ctx.restore();
}


module.exports = { createInkLayer, drawArena };
