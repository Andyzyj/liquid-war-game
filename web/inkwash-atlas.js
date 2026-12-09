// Each plate pairs a composed shan-shui vignette with the actual mission topography.
function drawInkWashChart(canvas, level, index) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = Math.round(width * dpr),
    py = Math.round(height * dpr);
  const cacheKey = 'ink-' + index;
  if (canvas.dataset.drawn === cacheKey && canvas.width === px && canvas.height === py) return;
  canvas.width = px;
  canvas.height = py;
  canvas.dataset.drawn = cacheKey;
  const g = canvas.getContext('2d');
  const W = 240,
    H = 112,
    tau = Math.PI * 2;
  g.setTransform(px / W, 0, 0, py / H, 0, 0);
  const plates = [
    {
      peaks: [
        [138, 32, 17],
        [171, 44, 33],
        [202, 30, 21],
        [226, 35, 24],
      ],
      ink: [67, 86, 73],
      mist: [149, 159, 137],
      water: true,
    },
    {
      peaks: [
        [146, 31, 29],
        [176, 33, 53],
        [211, 31, 49],
        [238, 26, 30],
      ],
      ink: [62, 78, 70],
      mist: [146, 155, 142],
    },
    {
      peaks: [
        [135, 40, 18],
        [180, 44, 40],
        [218, 31, 27],
        [252, 30, 43],
      ],
      ink: [67, 86, 81],
      mist: [143, 159, 146],
      sun: [141, 23],
      water: true,
    },
    {
      peaks: [
        [150, 22, 24],
        [174, 21, 56],
        [195, 16, 30],
        [219, 20, 58],
        [244, 17, 30],
      ],
      ink: [67, 76, 64],
      mist: [151, 151, 130],
    },
    {
      peaks: [
        [140, 31, 14],
        [163, 18, 28],
        [181, 12, 20],
        [200, 22, 35],
        [222, 18, 18],
        [243, 24, 26],
      ],
      ink: [105, 77, 60],
      mist: [171, 148, 122],
      water: true,
    },
    {
      peaks: [
        [137, 50, 14],
        [175, 55, 28],
        [204, 47, 40],
        [231, 40, 54],
        [254, 22, 40],
      ],
      ink: [63, 82, 70],
      mist: [147, 157, 133],
    },
    {
      peaks: [
        [151, 40, 40],
        [181, 20, 17],
        [214, 37, 46],
        [244, 22, 16],
      ],
      ink: [64, 86, 76],
      mist: [143, 157, 139],
      sun: [187, 20],
    },
    {
      peaks: [
        [131, 24, 20],
        [153, 32, 47],
        [175, 13, 20],
        [213, 21, 29],
        [234, 33, 59],
      ],
      ink: [70, 77, 71],
      mist: [153, 154, 139],
    },
    {
      peaks: [
        [140, 24, 17],
        [161, 19, 40],
        [188, 26, 55],
        [214, 19, 45],
        [239, 23, 32],
      ],
      ink: [66, 78, 67],
      mist: [152, 158, 137],
    },
    {
      peaks: [
        [128, 26, 13],
        [149, 35, 20],
        [179, 44, 26],
        [212, 47, 31],
        [250, 43, 37],
      ],
      ink: [60, 78, 73],
      mist: [142, 154, 140],
      sun: [174, 23],
      water: true,
    },
  ];
  const plate = plates[index] || plates[0];
  const ridgeStyle = [0.95, 0.72, 0.94, 0.37, 0.54, 0.82, 0.68, 0.52, 0.75, 1.05][index] || 0.82;
  let seed = 7237 + index * 389;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const ink = (rgb, alpha) => 'rgba(' + rgb.join(',') + ',' + alpha + ')';
  function line(x1, y1, x2, y2, color, size) {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineWidth = size;
    g.strokeStyle = color;
    g.stroke();
  }
  function disk(x, y, r, color) {
    g.beginPath();
    g.arc(x, y, r, 0, tau);
    g.fillStyle = color;
    g.fill();
  }
  const paper = g.createLinearGradient(0, 0, W, H);
  paper.addColorStop(0, '#f7efdd');
  paper.addColorStop(0.45, '#f3ecd9');
  paper.addColorStop(1, '#e4d8ba');
  g.fillStyle = paper;
  g.fillRect(0, 0, W, H);
  if (plate.sun) {
    for (let i = 5; i >= 0; i--)
      disk(plate.sun[0], plate.sun[1], 6 + i * 0.45, ink([166, 82, 59], i === 0 ? 0.32 : 0.024));
  }

  // Wet, receding washes end in mist. The near ridges carry short broken
  // hemp-fibre strokes running down the face, leaving bare paper between them.
  function ridge(layer) {
    const distant = layer === 0;
    const base = distant ? 70 : 87;
    const displacement = distant ? -27 : 0;
    const stretch = distant ? 0.69 : 1;
    const spectrum = distant ? plate.mist : plate.ink;
    const offset = index * 0.83 + layer * 3.1;
    const outline = new Float32Array(W + 1);
    for (let x = 0; x <= W; x++) {
      let height = 0;
      for (const [center, radius, summit] of plate.peaks) {
        const d = (x - center - displacement) / radius;
        const profile = Math.max(0, 1 - Math.abs(d * (d > 0 ? 0.9 : 1.1)));
        const silhouette =
          index === 2 || index === 6 || index === 9 ? Math.sin((profile * Math.PI) / 2) : profile;
        height = Math.max(height, summit * silhouette ** ridgeStyle);
      }
      const serration =
        Math.sin(x * 0.25 + offset) * 1.7 +
        Math.sin(x * 0.72 - offset) * 1.05 +
        Math.sin(x * 0.12 + offset * 1.9) * 2.4;
      outline[x] = base - height * stretch + Math.min(1, height / 9) * serration;
    }
    const wash = g.createLinearGradient(0, base - 53, 0, base + 4);
    wash.addColorStop(0, ink(spectrum, distant ? 0.34 : 0.6));
    wash.addColorStop(0.59, ink(spectrum, distant ? 0.2 : 0.37));
    wash.addColorStop(1, ink(spectrum, 0));
    g.fillStyle = wash;
    g.beginPath();
    g.moveTo(0, base + 6);
    for (let x = 0; x <= W; x += 1) g.lineTo(x, outline[x]);
    g.lineTo(W, base + 6);
    g.closePath();
    g.fill();

    for (let i = 0; i < (distant ? 100 : 320); i++) {
      const x = 80 + random() * 159,
        top = outline[x | 0],
        depth = base - top;
      if (depth < 5) continue;
      const f = random() ** 1.4,
        y = top + depth * f;
      const long = (1 - f) * (1 + random() * depth * 0.39);
      const drift = -(0.5 + random() * 3.1);
      const slope = outline[Math.min(W, (x | 0) + 2)] - outline[Math.max(0, (x | 0) - 2)];
      const dark = (slope < 0 ? 0.5 : 1) * (distant ? 0.15 : 0.4) * (1 - f * 0.7);
      g.strokeStyle = ink(spectrum, dark);
      g.lineWidth = 0.28 + random() * (distant ? 0.6 : 1.05);
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + drift * 0.55, y + long * 0.29, x + drift, y + long);
      g.stroke();
    }
    for (let x = 86; x < W; x += 1 + ((random() * 3) | 0)) {
      const y = outline[x];
      if (base - y < 5 || random() > (distant ? 0.25 : 0.63)) continue;
      const next = Math.min(W, x + 1 + ((random() * 4) | 0));
      line(
        x,
        y + 0.2,
        next,
        outline[next] + 0.25,
        ink(spectrum, distant ? 0.2 : 0.47),
        distant ? 0.38 : 0.64
      );
      if (!distant && random() < 0.38) {
        const n = 2 + ((random() * 4) | 0);
        for (let j = 0; j < n; j++)
          disk(x + random() * 3, y + random() * 1.8, 0.22 + random() * 0.55, ink(spectrum, 0.41));
      }
    }
    if (distant) return;
    if ([1, 3, 5, 8].includes(index)) {
      const trees = [164 + (index % 4), 173 + (index % 6), 226 - (index % 5)];
      for (const x of trees) {
        const y = outline[x] + 1,
          h = 4.5 + random() * 2.8;
        line(x, y, x + 0.85, y - h, ink(spectrum, 0.76), 0.62);
        for (let j = 1; j <= 3; j++) {
          const b = (h * j) / 4,
            reach = (1.2 - j * 0.21) * (1.2 + random() * 1.4);
          g.beginPath();
          g.moveTo(x - reach, y - b + 0.55);
          g.quadraticCurveTo(x - 0.1, y - b - 1.4, x + reach * 0.93, y - b - 0.25);
          g.strokeStyle = ink(spectrum, 0.68);
          g.lineWidth = 0.65;
          g.stroke();
        }
      }
    }
  }
  ridge(0);
  ridge(1);

  // Short lateral touches below the landforms suggest still water and damp shore.
  for (let i = 0; i < 58; i++) {
    const x = 90 + random() * 154,
      y = 76 + random() * 32,
      length = 3 + random() * (plate.water ? 20 : 11);
    line(
      x,
      y,
      x + length,
      y + (random() - 0.5) * 0.8,
      ink(plate.ink, 0.06 + random() * 0.12),
      0.22 + random() * 0.47
    );
  }
  if (plate.water) {
    const x = 170 + ((index * 11) % 44),
      y = 86 + (index % 3) * 4;
    g.fillStyle = ink(plate.ink, 0.84);
    g.beginPath();
    g.moveTo(x - 6, y - 1.15);
    g.quadraticCurveTo(x, y + 1.1, x + 6.4, y - 0.8);
    g.quadraticCurveTo(x + 0.5, y + 3.3, x - 3.8, y + 1.2);
    g.closePath();
    g.fill();
    disk(x + 0.8, y - 2.9, 0.65, ink(plate.ink, 0.8));
    line(x + 0.7, y - 2.2, x - 0.3, y - 0.6, ink(plate.ink, 0.9), 0.8);
    line(x + 0.8, y - 1.6, x + 4.7, y + 1.9, ink(plate.ink, 0.78), 0.42);
  }

  // The survey on the left mirrors the mission’s wall, gate, pump and spawn positions.
  const project = (p) => [
    62 + (p.x / 360) * 74 + (p.y / 484) * 12,
    18 + (p.y / 484) * 68 - (p.x / 360) * 8,
  ];
  for (const r of level.walls) {
    const a = project(r),
      b = project({ x: r.x + r.w, y: r.y }),
      c = project({ x: r.x + r.w, y: r.y + r.h }),
      d = project({ x: r.x, y: r.y + r.h });
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.quadraticCurveTo((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5 - 1, b[0], b[1]);
    g.lineTo(c[0], c[1]);
    g.quadraticCurveTo((c[0] + d[0]) * 0.5, (c[1] + d[1]) * 0.5 + 0.8, d[0], d[1]);
    g.closePath();
    g.fillStyle = ink(plate.ink, 0.25);
    g.fill();
    line(a[0], a[1], b[0], b[1], ink(plate.ink, 0.57), 0.7);
    line(d[0], d[1] + 0.8, c[0] - 1, c[1] + 0.8, ink(plate.ink, 0.27), 0.45);
  }
  for (const lock of level.gates || []) {
    const a = project(lock),
      b = project({ x: lock.x + lock.w, y: lock.y + lock.h });
    g.setLineDash([1.4, 1.25]);
    line(a[0], a[1], b[0], b[1], 'rgba(143,72,46,.73)', 0.88);
    g.setLineDash([]);
  }
  const itinerary = [level.spawns[0], ...(level.pumps.length ? level.pumps : [level.spawns[1]])].map(
    project
  );
  g.beginPath();
  itinerary.forEach(([x, y], n) => (n ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.setLineDash([1.25, 2.25]);
  g.strokeStyle = 'rgba(144,64,45,.76)';
  g.lineWidth = 0.85;
  g.stroke();
  g.setLineDash([]);
  itinerary.forEach(([x, y], n) => {
    const color = n === 0 ? '#3d6660' : '#954735',
      radius = n === 0 ? 2.7 : 2.35;
    disk(x, y, radius + 0.6, '#f4e9d1');
    g.beginPath();
    g.arc(x, y, radius, 0, tau);
    g.lineWidth = 0.85;
    g.strokeStyle = color;
    g.stroke();
    disk(x, y, 0.95, color);
  });

  // Sparse darker and lighter fibres break up wash and ink alike on the paper.
  g.lineCap = 'round';
  for (let i = 0; i < 320; i++) {
    const x = random() * W,
      y = random() * H;
    line(
      x,
      y,
      x + 0.25 + random() * 2.5,
      y + (random() - 0.5) * 0.55,
      random() > 0.4 ? 'rgba(99,76,44,.065)' : 'rgba(255,250,225,.29)',
      0.25 + random() * 0.29
    );
  }
}
