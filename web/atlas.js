// Each hydrographic miniature plots its mission’s reefs, locks and survey route.
function drawTideChart(canvas, level, index) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio || 1, 2);
  const px = Math.round(w * scale),
    py = Math.round(h * scale);
  if (canvas.width === px && canvas.height === py && canvas.dataset.drawn) return;
  canvas.width = px;
  canvas.height = py;
  canvas.dataset.drawn = '1';
  const g = canvas.getContext('2d');
  g.scale(scale, scale);
  const palettes = [
    ['#11272d', '#205456', '#73c1ac'],
    ['#15252d', '#30494e', '#99c0b4'],
    ['#12242c', '#1e4856', '#76b8bf'],
    ['#14282d', '#294e4d', '#97c0a4'],
    ['#20252c', '#4d3c3b', '#c69e83'],
    ['#13282f', '#204e50', '#70b6b3'],
    ['#122530', '#234852', '#8aacb7'],
    ['#20252e', '#42414d', '#b39eaa'],
    ['#142730', '#244c57', '#8aafb7'],
    ['#18272d', '#355044', '#b9bea0'],
  ];
  const [dark, mid, light] = palettes[index % palettes.length];
  const wash = g.createLinearGradient(0, h, w, 0);
  wash.addColorStop(0, dark);
  wash.addColorStop(1, mid);
  g.fillStyle = wash;
  g.fillRect(0, 0, w, h);
  const ox = w * 0.75,
    oy = h * 0.43,
    unit = Math.min(w / 215, h / 120);
  const phase = index * 0.83 + 0.6;
  const bed = (a, b) => {
    const x = (a - ox) / (unit * 48),
      y = (b - oy) / (unit * 31);
    return (
      0.65 * Math.sin(x * 0.9 + y * 0.65 + phase) +
      0.48 * Math.cos(y * 1.7 - x * 0.29 - phase) +
      0.33 * Math.sin(1.55 * x - 0.68 * y + phase * 2) +
      0.15 * Math.sin(2.4 * y + Math.cos(x)) +
      0.27 * Math.cos(x * x * 0.21 + y * 0.4) -
      0.02 * x * x
    );
  };
  const step = 5,
    nx = Math.ceil(w / step) + 1,
    ny = Math.ceil(h / step) + 1;
  const samples = new Float32Array(nx * ny);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) samples[y * nx + x] = bed(x * step, y * step);
  for (let k = -11; k <= 12; k++) {
    const depth = k * 0.15;
    g.beginPath();
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        const p = y * nx + x,
          v0 = samples[p],
          v1 = samples[p + 1],
          v2 = samples[p + nx + 1],
          v3 = samples[p + nx];
        let hits = 0;
        const mark = (a, b) => {
          if (hits++ % 2 === 0) g.moveTo((x + a) * step, (y + b) * step);
          else g.lineTo((x + a) * step, (y + b) * step);
        };
        if (v0 >= depth !== v1 >= depth) mark((depth - v0) / (v1 - v0), 0);
        if (v1 >= depth !== v2 >= depth) mark(1, (depth - v1) / (v2 - v1));
        if (v2 >= depth !== v3 >= depth) mark((depth - v3) / (v2 - v3), 1);
        if (v3 >= depth !== v0 >= depth) mark(0, (depth - v0) / (v3 - v0));
      }
    g.strokeStyle = light + (k % 4 === 0 ? '70' : '38');
    g.lineWidth = k % 4 === 0 ? 0.8 : 0.56;
    g.stroke();
  }
  g.lineWidth = 0.6;
  g.strokeStyle = '#aecac121';
  g.beginPath();
  for (let x = 12; x < w; x += 24) {
    g.moveTo(x, 0);
    g.lineTo(x, h);
  }
  for (let y = 10; y < h; y += 24) {
    g.moveTo(0, y);
    g.lineTo(w, y);
  }
  g.stroke();
  const project = (p) => [
    ox + (p.x - 180) * 0.19 * unit + (p.y - 242) * 0.055 * unit,
    oy + (p.y - 242) * 0.136 * unit - (p.x - 180) * 0.042 * unit,
  ];
  for (const r of level.walls) {
    const corners = [
      { x: r.x, y: r.y },
      { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.h },
      { x: r.x, y: r.y + r.h },
    ];
    g.beginPath();
    corners.forEach((p, i) => {
      const [x, y] = project(p);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.closePath();
    g.fillStyle = '#15252c90';
    g.fill();
    g.strokeStyle = light + '79';
    g.lineWidth = 0.8;
    g.stroke();
  }
  const route = [level.spawns[0], ...(level.pumps.length ? level.pumps : [level.spawns[1]])].map(project);
  g.beginPath();
  route.forEach(([x, y], i) => {
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  });
  g.strokeStyle = '#c1f4dcb5';
  g.lineWidth = 1;
  g.setLineDash([2.5, 3]);
  g.stroke();
  g.setLineDash([]);
  route.forEach(([x, y], i) => {
    const accent = i === 0 ? '#8ae5ce' : level.pumps.length ? '#ece9bb' : '#f5a082';
    g.beginPath();
    g.arc(x, y, i === 0 ? 3.2 : 2.4, 0, Math.PI * 2);
    g.strokeStyle = accent;
    g.lineWidth = 0.9;
    g.stroke();
    g.beginPath();
    g.arc(x, y, 1.05, 0, Math.PI * 2);
    g.fillStyle = accent;
    g.fill();
  });
}
