(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const canvas = $("motion-canvas");
  const context = canvas.getContext("2d", { alpha: false });
  const video = $("camera-source");
  const sampleCanvas = document.createElement("canvas");
  const sampleContext = sampleCanvas.getContext("2d", { willReadFrequently: true });
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const defaults = { sensitivity: 55, minimumArea: 12, gravity: 100, style: "solid", color: "#c3f36b", trails: true, mirror: true, demo: true };
  const settings = { ...defaults };
  const state = {
    stream: null, pendingStream: null, starting: false, paused: false, requestId: 0,
    width: 0, height: 0, dpr: 1, tracks: [], nextId: 1, clock: 0,
    lastFrame: 0, accumulator: 0, lastSample: 0, lastVideoTime: -1,
    lastMetrics: 0, processedFrames: 0, fps: 0, activity: 0, lastTrail: 0,
    previousColliders: new Map(),
  };

  // Camera frames are processed locally in a detached canvas, which also
  // supplies the faint background so it stays aligned and freezes on pause.
  class MotionDetector {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      const size = width * height;
      this.previous = new Float32Array(size);
      this.current = new Float32Array(size);
      this.energy = new Float32Array(size);
      this.mask = new Uint8Array(size);
      this.expanded = new Uint8Array(size);
      this.closed = new Uint8Array(size);
      this.visited = new Uint8Array(size);
      this.queue = new Int32Array(size);
      this.warmed = false;
    }

    reset() {
      this.warmed = false;
      this.energy.fill(0);
    }

    detect(pixels, sensitivity, minimumArea) {
      const { width: w, height: h, previous, current, energy, mask, expanded, closed, visited, queue } = this;
      const size = w * h;
      let meanChange = 0;
      for (let i = 0, p = 0; i < size; i++, p += 4) {
        current[i] = pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114;
        meanChange += current[i] - previous[i];
      }
      if (!this.warmed) {
        previous.set(current);
        this.warmed = true;
        return { blobs: [], activity: 0 };
      }

      // Compensate for whole-frame exposure changes. A short temporal hold
      // joins adjacent moving edges without retaining stationary objects.
      meanChange /= size;
      const threshold = 48 - sensitivity * 0.43;
      let moving = 0;
      for (let i = 0; i < size; i++) {
        const difference = Math.abs(current[i] - previous[i] - meanChange);
        energy[i] = difference > threshold ? 1 : energy[i] * 0.72;
        mask[i] = energy[i] > 0.36 ? 1 : 0;
        moving += mask[i];
      }
      previous.set(current);

      // Morphological closing bridges small gaps in a moving silhouette.
      expanded.fill(0);
      closed.fill(0);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          expanded[i] = mask[i - w - 1] | mask[i - w] | mask[i - w + 1] |
            mask[i - 1] | mask[i] | mask[i + 1] |
            mask[i + w - 1] | mask[i + w] | mask[i + w + 1];
        }
      }
      for (let y = 2; y < h - 2; y++) {
        for (let x = 2; x < w - 2; x++) {
          const i = y * w + x;
          closed[i] = expanded[i - w - 1] & expanded[i - w] & expanded[i - w + 1] &
            expanded[i - 1] & expanded[i] & expanded[i + 1] &
            expanded[i + w - 1] & expanded[i + w] & expanded[i + w + 1];
        }
      }

      visited.fill(0);
      const candidates = [];
      const minimumPixels = Math.max(9, size * minimumArea / 10000);
      for (let start = 0; start < size; start++) {
        if (!closed[start] || visited[start]) continue;
        let head = 0, tail = 1, sumX = 0, sumY = 0;
        const boundary = [];
        queue[0] = start;
        visited[start] = 1;
        while (head < tail) {
          const i = queue[head++];
          const x = i % w;
          const y = Math.floor(i / w);
          sumX += x;
          sumY += y;
          if (!closed[i - 1] || !closed[i + 1] || !closed[i - w] || !closed[i + w]) boundary.push({ x, y });
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const neighbor = ny * w + nx;
              if (closed[neighbor] && !visited[neighbor]) {
                visited[neighbor] = 1;
                queue[tail++] = neighbor;
              }
            }
          }
        }
        if (tail >= minimumPixels && tail < size * 0.85 && boundary.length >= 3) {
          candidates.push({ area: tail, x: sumX / tail / w, y: sumY / tail / h, boundary });
        }
      }
      candidates.sort((a, b) => b.area - a.area);
      const blobs = candidates.slice(0, 12).map((blob) => {
        const hull = convexHull(blob.boundary);
        const points = resamplePolygon(hull, 40).map((p) => ({
          x: blob.x + (p.x / w - blob.x) * 1.06,
          y: blob.y + (p.y / h - blob.y) * 1.06,
        }));
        return { x: blob.x, y: blob.y, area: blob.area / size, points };
      });
      return { blobs, activity: moving / size * 100 };
    }
  }

  function convexHull(points) {
    points.sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [], upper = [];
    for (const point of points) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
      lower.push(point);
    }
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
      upper.push(point);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function resamplePolygon(points, count) {
    const lengths = [];
    let total = 0;
    for (let i = 0; i < points.length; i++) {
      const next = points[(i + 1) % points.length];
      total += Math.hypot(next.x - points[i].x, next.y - points[i].y);
      lengths.push(total);
    }
    if (total === 0) return Array.from({ length: count }, () => ({ ...points[0] }));
    let edge = 0;
    return Array.from({ length: count }, (_, i) => {
      const distance = total * i / count;
      while (edge < lengths.length - 1 && lengths[edge] < distance) edge++;
      const before = edge ? lengths[edge - 1] : 0;
      const fraction = (distance - before) / (lengths[edge] - before || 1);
      const a = points[edge], b = points[(edge + 1) % points.length];
      return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
    });
  }

  // Align polygon samples before smoothing so rotating hulls do not twist.
  function alignPoints(previous, next) {
    let bestOffset = 0, bestDistance = Infinity;
    for (let offset = 0; offset < next.length; offset++) {
      let distance = 0;
      for (let i = 0; i < next.length; i += 4) {
        const p = next[(i + offset) % next.length];
        distance += (p.x - previous[i].x) ** 2 + (p.y - previous[i].y) ** 2;
      }
      if (distance < bestDistance) { bestDistance = distance; bestOffset = offset; }
    }
    return next.map((_, i) => next[(i + bestOffset) % next.length]);
  }

  let detector = null;
  let physics = null;

  function updateTracks(blobs, now) {
    const unmatched = new Set(state.tracks);
    const nextTracks = [];
    for (const blob of blobs) {
      let match = null, nearest = Infinity;
      for (const track of unmatched) {
        const distance = Math.hypot(track.x - blob.x, track.y - blob.y);
        const limit = Math.max(0.12, Math.sqrt(Math.max(blob.area, track.area)) * 0.9);
        if (distance < limit && distance < nearest) { match = track; nearest = distance; }
      }
      if (match) {
        unmatched.delete(match);
        const aligned = alignPoints(match.points, blob.points);
        match.points = match.points.map((p, i) => ({ x: p.x + (aligned[i].x - p.x) * 0.48, y: p.y + (aligned[i].y - p.y) * 0.48 }));
        match.x += (blob.x - match.x) * 0.48;
        match.y += (blob.y - match.y) * 0.48;
        match.area = blob.area;
        match.missed = 0;
        match.opacity = Math.min(1, match.opacity + 0.3);
      } else {
        match = { ...blob, id: state.nextId++, opacity: 0.65, missed: 0, history: [] };
      }
      nextTracks.push(match);
    }
    for (const track of unmatched) {
      track.missed++;
      track.opacity *= 0.73;
      if (track.missed <= 7) nextTracks.push(track);
    }
    state.tracks = nextTracks;
    if (settings.trails && now - state.lastTrail > 75) {
      for (const track of state.tracks) {
        track.history.push({ points: track.points.map((p) => ({ ...p })), x: track.x, y: track.y, time: now });
        if (track.history.length > 8) track.history.shift();
      }
      state.lastTrail = now;
    }
    for (const track of state.tracks) track.history = track.history.filter((trail) => now - trail.time < 650);
  }


  // Collision geometry is the same flattened quadratic outline used to draw
  // each blob. Bounding boxes only reject distant bodies; they are not walls.
  function circleContact(circle, collider, padding = 1.5) {
    const radius = circle.r + padding;
    if (circle.x + radius < collider.minX || circle.x - radius > collider.maxX ||
        circle.y + radius < collider.minY || circle.y - radius > collider.maxY) return null;
    const points = collider.points;
    let inside = false, closestDistance = Infinity, closestX = 0, closestY = 0;
    let edgeX = 1, edgeY = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[j], b = points[i];
      if ((a.y > circle.y) !== (b.y > circle.y) &&
          circle.x < (b.x - a.x) * (circle.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
      const dx = b.x - a.x, dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared ? Math.max(0, Math.min(1, ((circle.x - a.x) * dx + (circle.y - a.y) * dy) / lengthSquared)) : 0;
      const x = a.x + dx * t, y = a.y + dy * t;
      const distance = (circle.x - x) ** 2 + (circle.y - y) ** 2;
      if (distance < closestDistance) {
        closestDistance = distance; closestX = x; closestY = y; edgeX = dx; edgeY = dy;
      }
    }
    const distance = Math.sqrt(closestDistance);
    if (!inside && distance >= radius) return null;
    let nx, ny;
    if (distance > 0.000001) {
      nx = (inside ? closestX - circle.x : circle.x - closestX) / distance;
      ny = (inside ? closestY - circle.y : circle.y - closestY) / distance;
    } else {
      const length = Math.hypot(edgeX, edgeY) || 1;
      nx = collider.winding * edgeY / length;
      ny = -collider.winding * edgeX / length;
    }
    return { nx, ny, depth: inside ? radius + distance : radius - distance };
  }

  class CirclePhysics {
    constructor(width, height, count = 50) {
      this.width = width;
      this.height = height;
      this.count = count;
      this.circles = [];
      this.time = 0;
      this.reset();
    }

    reset() {
      this.circles = Array.from({ length: this.count }, () => ({
        x: 12 + Math.random() * Math.max(1, this.width - 24),
        y: 12 + Math.random() * Math.max(1, this.height - 24),
        vx: (Math.random() - 0.5) * 75,
        vy: (Math.random() - 0.5) * 75,
        r: 5 + Math.random() * 4,
        parked: false,
      }));
    }

    resize(width, height) {
      const scaleX = width / this.width, scaleY = height / this.height;
      for (const circle of this.circles) {
        circle.x *= scaleX;
        circle.y *= scaleY;
      }
      this.width = width;
      this.height = height;
      for (const circle of this.circles) this.wallCollision(circle);
    }

    wallCollision(circle) {
      const minX = circle.r + 1, maxX = Math.max(minX, this.width - circle.r - 1);
      const minY = circle.r + 1, maxY = Math.max(minY, this.height - circle.r - 1);
      if (circle.x < minX) { circle.x = minX; if (circle.vx < 0) circle.vx *= -0.65; }
      if (circle.x > maxX) { circle.x = maxX; if (circle.vx > 0) circle.vx *= -0.65; }
      if (circle.y < minY) { circle.y = minY; if (circle.vy < 0) circle.vy *= -0.65; }
      if (circle.y > maxY) { circle.y = maxY; if (circle.vy > 0) circle.vy *= -0.65; }
    }

    resolveBlobs(circle, colliders) {
      for (const collider of colliders) {
        const contact = circleContact(circle, collider);
        if (!contact) continue;
        circle.x += contact.nx * (contact.depth + 0.02);
        circle.y += contact.ny * (contact.depth + 0.02);
        const relativeNormal = (circle.vx - collider.vx) * contact.nx + (circle.vy - collider.vy) * contact.ny;
        if (relativeNormal < 0) {
          circle.vx -= contact.nx * relativeNormal * 1.55;
          circle.vy -= contact.ny * relativeNormal * 1.55;
        }
      }
    }

    resolvePair(a, b) {
      if (a.parked || b.parked) return;
      let dx = b.x - a.x, dy = b.y - a.y;
      const minimum = a.r + b.r;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared >= minimum * minimum) return;
      let distance = Math.sqrt(lengthSquared);
      if (distance < 0.00001) { dx = 1; dy = 0; distance = 1; }
      const nx = dx / distance, ny = dy / distance;
      const inverseA = 1 / (a.r * a.r), inverseB = 1 / (b.r * b.r);
      const inverseSum = inverseA + inverseB;
      const correction = Math.max(0, minimum - distance + 0.02);
      a.x -= nx * correction * inverseA / inverseSum;
      a.y -= ny * correction * inverseA / inverseSum;
      b.x += nx * correction * inverseB / inverseSum;
      b.y += ny * correction * inverseB / inverseSum;
      const normalSpeed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (normalSpeed >= 0) return;
      const impulse = -1.7 * normalSpeed / inverseSum;
      a.vx -= impulse * inverseA * nx; a.vy -= impulse * inverseA * ny;
      b.vx += impulse * inverseB * nx; b.vy += impulse * inverseB * ny;
    }

    isFree(circle, colliders) {
      return circle.x >= circle.r + 0.5 && circle.x <= this.width - circle.r - 0.5 &&
        circle.y >= circle.r + 0.5 && circle.y <= this.height - circle.r - 0.5 &&
        !colliders.some((collider) => circleContact(circle, collider, 1.3));
    }

    findFreePosition(circle, colliders) {
      // A changing blob can engulf a body or trap it against a wall. Find an
      // actual free location rather than allowing a residual intersection.
      const originX = circle.parked ? this.width / 2 : circle.x;
      const originY = circle.parked ? this.height / 2 : circle.y;
      const margin = circle.r + 2;
      const step = Math.max(circle.r * 2 + 3, this.width / 32, this.height / 24, 18);
      let best = null, bestDistance = Infinity;
      const candidate = { x: 0, y: 0, r: circle.r };
      for (let y = margin; y <= this.height - margin; y += step) {
        for (let x = margin; x <= this.width - margin; x += step) {
          const distance = (x - originX) ** 2 + (y - originY) ** 2;
          if (distance >= bestDistance) continue;
          candidate.x = x; candidate.y = y;
          if (this.isFree(candidate, colliders)) { best = { x, y }; bestDistance = distance; }
        }
      }
      if (best) {
        circle.x = best.x; circle.y = best.y;
        circle.vx *= 0.4; circle.vy *= 0.4;
        circle.parked = false;
      } else {
        // When blobs cover the entire canvas there is no legal visible
        // position. Keep the body outside until free space becomes available.
        circle.parked = true;
        circle.retryAfter = this.time + 0.25;
        circle.x = Math.min(-circle.r * 4, ...colliders.map((collider) => collider.minX - circle.r * 2));
        circle.y = Math.min(-circle.r * 4, ...colliders.map((collider) => collider.minY - circle.r * 2));
      }
    }

    enforceConstraints(colliders) {
      for (const circle of this.circles) {
        if (circle.parked) {
          if (this.time >= (circle.retryAfter || 0)) this.findFreePosition(circle, colliders);
          continue;
        }
        for (let pass = 0; pass < 5; pass++) {
          this.wallCollision(circle);
          this.resolveBlobs(circle, colliders);
          if (this.isFree(circle, colliders)) break;
        }
        if (!this.isFree(circle, colliders)) this.findFreePosition(circle, colliders);
      }
    }

    step(dt, colliders, gravity) {
      this.time += dt;
      const drag = Math.exp(-0.28 * dt);
      const maximumAcceleration = 1800 * Math.max(1, gravity / 2);
      for (const circle of this.circles) {
        if (circle.parked) continue;
        let ax = 0, ay = 0;
        for (const collider of colliders) {
          const dx = collider.x - circle.x, dy = collider.y - circle.y;
          const distance = Math.hypot(dx, dy) || 1;
          const mass = Math.min(12, Math.max(0.8, collider.area / 6000));
          const acceleration = Math.min(maximumAcceleration, 900000 * mass * gravity / (distance * distance + 3600));
          ax += dx / distance * acceleration;
          ay += dy / distance * acceleration;
        }
        circle.vx = (circle.vx + ax * dt) * drag;
        circle.vy = (circle.vy + ay * dt) * drag;
        const speed = Math.hypot(circle.vx, circle.vy);
        if (speed > 420) { circle.vx *= 420 / speed; circle.vy *= 420 / speed; }
        circle.x += circle.vx * dt;
        circle.y += circle.vy * dt;
      }
      for (let pass = 0; pass < 4; pass++) {
        for (let i = 0; i < this.circles.length; i++) {
          for (let j = i + 1; j < this.circles.length; j++) this.resolvePair(this.circles[i], this.circles[j]);
        }
        for (const circle of this.circles) {
          if (circle.parked) continue;
          this.wallCollision(circle);
          this.resolveBlobs(circle, colliders);
        }
      }
      this.enforceConstraints(colliders);
    }
  }


  function resizeCanvas() {
    const bounds = $("canvas-stage").getBoundingClientRect();
    const width = Math.max(1, bounds.width), height = Math.max(1, bounds.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (width === state.width && height === state.height && dpr === state.dpr) return;
    state.width = width; state.height = height; state.dpr = dpr;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (physics) physics.resize(width, height);
    else physics = new CirclePhysics(width, height);
    state.previousColliders.clear();
  }

  function mapPoint(point, isPreview) {
    if (isPreview) return { x: (settings.mirror ? point.x : 1 - point.x) * state.width, y: point.y * state.height };
    const scale = Math.max(state.width / sampleCanvas.width, state.height / sampleCanvas.height);
    const width = sampleCanvas.width * scale, height = sampleCanvas.height * scale;
    return { x: (settings.mirror ? 1 - point.x : point.x) * width + (state.width - width) / 2, y: point.y * height + (state.height - height) / 2 };
  }

  function smoothOutline(points) {
    const outline = [];
    for (let i = 0; i < points.length; i++) {
      const previous = points[(i + points.length - 1) % points.length];
      const control = points[i], next = points[(i + 1) % points.length];
      const a = { x: (previous.x + control.x) / 2, y: (previous.y + control.y) / 2 };
      const b = { x: (next.x + control.x) / 2, y: (next.y + control.y) / 2 };
      for (let sample = 0; sample < 4; sample++) {
        const t = sample / 4, s = 1 - t;
        outline.push({ x: s * s * a.x + 2 * s * t * control.x + t * t * b.x, y: s * s * a.y + 2 * s * t * control.y + t * t * b.y });
      }
    }
    return outline;
  }

  function makeColliders(blobs, isPreview, elapsed) {
    const colliders = blobs.map((blob) => {
      const points = smoothOutline(blob.points.map((point) => mapPoint(point, isPreview)));
      const center = mapPoint(blob, isPreview);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, signedArea = 0;
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x);
        minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
        signedArea += a.x * b.y - b.x * a.y;
      }
      const previous = state.previousColliders.get(blob.id);
      const vx = previous && elapsed > 0 ? Math.max(-400, Math.min(400, (center.x - previous.x) / elapsed)) : 0;
      const vy = previous && elapsed > 0 ? Math.max(-400, Math.min(400, (center.y - previous.y) / elapsed)) : 0;
      return { ...center, id: blob.id, points, minX, minY, maxX, maxY, winding: signedArea >= 0 ? 1 : -1, area: Math.abs(signedArea) / 2, vx, vy, blob };
    });
    state.previousColliders = new Map(colliders.map((collider) => [collider.id, { x: collider.x, y: collider.y }]));
    return colliders;
  }

  function polygonPath(points) {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) context.lineTo(points[i].x, points[i].y);
    context.closePath();
  }

  function tintColor(hex, multiplier) {
    const number = Number.parseInt(hex.slice(1), 16);
    return `rgb(${Math.round((number >> 16) * multiplier)}, ${Math.round(((number >> 8) & 255) * multiplier)}, ${Math.round((number & 255) * multiplier)})`;
  }

  function drawBlob(collider, isPreview) {
    const { blob } = collider;
    const color = settings.color;
    context.save();
    if (settings.trails) {
      for (const trail of blob.history || []) {
        const age = Math.max(0, 1 - (state.clock - trail.time) / 650);
        const outline = smoothOutline(trail.points.map((point) => mapPoint(point, isPreview)));
        polygonPath(outline);
        context.globalAlpha = age * 0.1 * blob.opacity;
        context.strokeStyle = color;
        context.lineWidth = 1;
        context.stroke();
      }
    }
    polygonPath(collider.points);
    context.globalAlpha = blob.opacity;
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = 1.5;
    if (settings.style === "glow") {
      context.shadowColor = color;
      context.shadowBlur = 30;
      context.globalAlpha *= 0.7;
      context.fill();
      context.globalAlpha = blob.opacity;
      context.stroke();
    } else if (settings.style === "outline") {
      context.globalAlpha *= 0.05;
      context.fill();
      context.globalAlpha = blob.opacity;
      context.stroke();
    } else {
      const gradient = context.createLinearGradient(collider.minX, collider.minY, collider.maxX, collider.maxY);
      gradient.addColorStop(0, color); gradient.addColorStop(1, tintColor(color, 0.76));
      context.fillStyle = gradient;
      context.fill();
      context.stroke();
    }
    context.restore();
  }

  function previewBlobs() {
    const time = reducedMotion.matches ? 0 : state.clock * 0.00024;
    return [
      { x: 0.35 + Math.sin(time) * 0.035, y: 0.4 + Math.cos(time * 0.8) * 0.035, rx: 0.125, ry: 0.225, phase: 0, id: 1 },
      { x: 0.73 + Math.cos(time * 0.75) * 0.025, y: 0.54 + Math.sin(time * 0.9) * 0.04, rx: 0.095, ry: 0.17, phase: 2.3, id: 2 },
    ].map((blob) => {
      const points = Array.from({ length: 48 }, (_, i) => {
        const angle = i / 48 * Math.PI * 2;
        const wobble = 1 + Math.sin(angle * 3 + time * 1.6 + blob.phase) * 0.14 + Math.cos(angle * 2 - time + blob.phase) * 0.09;
        return { x: blob.x + Math.cos(angle) * blob.rx * wobble, y: blob.y + Math.sin(angle) * blob.ry * wobble };
      });
      return { ...blob, points, opacity: 1, history: [] };
    });
  }

  function drawBackground() {
    const { width, height } = state;
    context.fillStyle = "#141a16";
    context.fillRect(0, 0, width, height);
    if (state.stream && detector?.warmed) {
      const scale = Math.max(width / sampleCanvas.width, height / sampleCanvas.height);
      const cameraWidth = sampleCanvas.width * scale;
      const cameraHeight = sampleCanvas.height * scale;
      context.save();
      context.globalAlpha = 0.08;
      context.translate(width / 2, height / 2);
      if (settings.mirror) context.scale(-1, 1);
      context.drawImage(sampleCanvas, -cameraWidth / 2, -cameraHeight / 2, cameraWidth, cameraHeight);
      context.restore();
    }
    context.strokeStyle = "#9bb0800c";
    context.lineWidth = 0.6;
    context.beginPath();
    for (let x = width % 44 / 2; x < width; x += 44) { context.moveTo(x, 0); context.lineTo(x, height); }
    for (let y = height % 44 / 2; y < height; y += 44) { context.moveTo(0, y); context.lineTo(width, y); }
    context.stroke();
  }

  function drawCircles() {
    context.save();
    context.fillStyle = "#f3eee2";
    context.strokeStyle = "#ffbf84";
    context.lineWidth = 1;
    for (const circle of physics.circles) {
      if (circle.parked) continue;
      context.beginPath();
      context.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
      context.fill();
      context.stroke();
    }
    context.restore();
  }

  function render(now) {
    const elapsed = state.lastFrame ? Math.max(0, Math.min((now - state.lastFrame) / 1000, 0.05)) : 0;
    state.lastFrame = now;
    if (!state.paused && !document.hidden) state.clock += elapsed * 1000;
    if (state.stream && !state.paused && !document.hidden && video.readyState >= 2 &&
        now - state.lastSample >= 1000 / 30 - 1.5 && video.currentTime !== state.lastVideoTime) {
      state.lastSample = now;
      state.lastVideoTime = video.currentTime;
      try {
        sampleContext.drawImage(video, 0, 0, sampleCanvas.width, sampleCanvas.height);
        const pixels = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
        const result = detector.detect(pixels.data, settings.sensitivity, settings.minimumArea);
        state.activity = result.activity;
        updateTracks(result.blobs, state.clock);
        state.processedFrames++;
      } catch (error) {
        stopCamera();
        showError("Frame processing failed. Restart the camera.");
        console.error("Frame processing failed:", error);
      }
    }
    const isPreview = !state.stream;
    const blobs = isPreview ? settings.demo ? previewBlobs() : [] : state.tracks;
    const colliders = makeColliders(blobs, isPreview, state.paused ? 0 : elapsed);
    if (!state.paused && !document.hidden) {
      state.accumulator = Math.min(state.accumulator + elapsed, 0.05);
      while (state.accumulator >= 1 / 120) {
        physics.step(1 / 120, colliders, settings.gravity / 100);
        state.accumulator -= 1 / 120;
      }
    }
    // Run positional correction even after resize, mirroring, or a new blob.
    physics.enforceConstraints(colliders);
    context.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    drawBackground();
    for (const collider of colliders) drawBlob(collider, isPreview);
    drawCircles();
    if (now - state.lastMetrics >= 700) {
      state.fps = Math.round(state.processedFrames * 1000 / (now - state.lastMetrics));
      state.processedFrames = 0;
      state.lastMetrics = now;
      updateMetrics(blobs.length);
    }
    requestAnimationFrame(render);
  }

  function updateMetrics(blobCount) {
    $("blob-count").textContent = String(blobCount ?? (state.stream ? state.tracks.filter((track) => !track.missed).length : settings.demo ? 2 : 0));
    $("motion-amount").textContent = state.stream ? state.activity.toFixed(1) : "0";
    $("frame-rate").textContent = String(state.stream && !state.paused ? state.fps : 0);
  }

  function announce(message) { $("live-announcement").textContent = message; }

  function showError(message) {
    $("error-notice").textContent = message;
    $("error-notice").hidden = false;
    announce(message);
  }

  function updateCameraUI() {
    $("camera-button").disabled = state.starting;
    $("camera-button").textContent = state.starting ? "Connecting..." : state.stream ? "Stop camera" : "Start camera";
    $("camera-button").setAttribute("aria-busy", String(state.starting));
    $("pause-button").textContent = state.paused ? "Resume" : "Pause";
    $("pause-button").setAttribute("aria-pressed", String(state.paused));
    $("camera-status").textContent = state.starting ? "Waiting for camera permission" :
      state.stream ? state.paused ? "Camera on, paused" : "Camera on" :
      state.paused ? "Paused" : settings.demo ? "Camera off (demo)" : "Camera off";
  }

  function waitForVideo() {
    if (video.readyState >= 2 && video.videoWidth) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        video.removeEventListener("loadeddata", ready);
        video.removeEventListener("error", failed);
      };
      const ready = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error("VideoUnavailable")); };
      const timeout = setTimeout(failed, 12000);
      video.addEventListener("loadeddata", ready);
      video.addEventListener("error", failed);
    });
  }

  async function startCamera() {
    if (state.starting || state.stream) return;
    $("error-notice").hidden = true;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      showError("Camera access requires localhost or HTTPS and a browser that supports getUserMedia.");
      return;
    }
    const requestId = ++state.requestId;
    state.starting = true;
    updateCameraUI();
    let acquiredStream = null;
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } },
        audio: false,
      });
      if (requestId !== state.requestId) { acquiredStream.getTracks().forEach((track) => track.stop()); return; }
      state.pendingStream = acquiredStream;
      video.srcObject = acquiredStream;
      await video.play();
      await waitForVideo();
      if (requestId !== state.requestId) { acquiredStream.getTracks().forEach((track) => track.stop()); return; }
      sampleCanvas.width = 320;
      sampleCanvas.height = Math.max(90, Math.min(570, Math.round(320 * video.videoHeight / video.videoWidth)));
      detector = new MotionDetector(sampleCanvas.width, sampleCanvas.height);
      state.stream = acquiredStream;
      state.pendingStream = null;
      state.paused = false;
      state.tracks = [];
      state.nextId = 1;
      state.previousColliders.clear();
      state.lastVideoTime = -1;
      state.processedFrames = 0;
      state.lastMetrics = performance.now();
      for (const track of acquiredStream.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (state.stream !== acquiredStream) return;
          stopCamera();
          showError("Camera disconnected or permission revoked.");
        }, { once: true });
      }
      announce("Camera on.");
    } catch (error) {
      if (acquiredStream) acquiredStream.getTracks().forEach((track) => track.stop());
      if (requestId !== state.requestId) return;
      state.pendingStream = null;
      video.srcObject = null;
      const messages = {
        NotAllowedError: "Camera access denied. Allow it in your browser's site settings and retry.",
        PermissionDeniedError: "Camera access denied. Allow it in your browser's site settings and retry.",
        NotFoundError: "No camera found.",
        DevicesNotFoundError: "No camera found.",
        NotReadableError: "Camera unavailable. Close other apps using it and retry.",
        TrackStartError: "Camera unavailable. Close other apps using it and retry.",
        OverconstrainedError: "Unsupported camera settings. Try another camera or browser.",
        SecurityError: "Camera access blocked by browser security settings.",
      };
      showError(messages[error.name] || "Camera failed to start. Check its connection and browser permissions.");
    } finally {
      if (requestId === state.requestId) { state.starting = false; updateCameraUI(); }
    }
  }

  function stopCamera() {
    state.requestId++;
    const streams = new Set([state.stream, state.pendingStream]);
    state.stream = null;
    state.pendingStream = null;
    state.starting = false;
    state.paused = false;
    for (const stream of streams) if (stream) stream.getTracks().forEach((track) => track.stop());
    video.pause();
    video.srcObject = null;
    sampleCanvas.width = 1;
    sampleCanvas.height = 1;
    detector = null;
    state.tracks = [];
    state.previousColliders.clear();
    state.activity = 0;
    state.fps = 0;
    state.processedFrames = 0;
    updateCameraUI();
    updateMetrics();
    announce("Camera off.");
  }

  function syncSettingsUI() {
    $("sensitivity").value = settings.sensitivity;
    $("minimum-area").value = settings.minimumArea;
    $("gravity").value = settings.gravity;
    $("sensitivity-value").value = `${settings.sensitivity}%`;
    $("minimum-area-value").value = `${(settings.minimumArea / 100).toFixed(2)}%`;
    $("gravity-value").value = `${settings.gravity}%`;
    $("blob-style").value = settings.style;
    $("blob-color").value = settings.color;
    for (const key of ["trails", "mirror", "demo"]) $(key).checked = settings[key];
  }

  $("camera-button").addEventListener("click", () => state.stream ? stopCamera() : startCamera());
  $("pause-button").addEventListener("click", () => {
    state.paused = !state.paused;
    if (!state.paused && detector) { detector.reset(); state.lastVideoTime = -1; }
    state.accumulator = 0;
    updateCameraUI();
    updateMetrics();
    announce(state.paused ? "Paused." : "Resumed.");
  });
  for (const [id, key] of [["sensitivity", "sensitivity"], ["minimum-area", "minimumArea"], ["gravity", "gravity"]]) {
    $(id).addEventListener("input", (event) => { settings[key] = Number(event.target.value); syncSettingsUI(); });
  }
  $("blob-style").addEventListener("change", (event) => { settings.style = event.target.value; });
  $("blob-color").addEventListener("input", (event) => { settings.color = event.target.value; });
  $("trails").addEventListener("change", (event) => {
    settings.trails = event.target.checked;
    if (!settings.trails) state.tracks.forEach((track) => { track.history = []; });
  });
  $("mirror").addEventListener("change", (event) => {
    settings.mirror = event.target.checked;
    state.previousColliders.clear();
  });
  $("demo").addEventListener("change", (event) => {
    settings.demo = event.target.checked;
    state.previousColliders.clear();
    updateCameraUI();
    updateMetrics();
  });
  $("reset-circles").addEventListener("click", () => { physics.reset(); announce("50 circles reset."); });
  $("reset-button").addEventListener("click", () => {
    Object.assign(settings, defaults);
    state.tracks.forEach((track) => { track.history = []; });
    state.previousColliders.clear();
    syncSettingsUI();
    updateCameraUI();
    announce("Settings reset.");
  });
  $("download-button").addEventListener("click", () => {
    canvas.toBlob((blob) => {
      if (!blob) { announce("PNG export failed."); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = `gravity-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      announce("PNG saved.");
    }, "image/png");
  });
  $("fullscreen-button").hidden = !Boolean($("canvas-stage").requestFullscreen);
  $("fullscreen-button").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $("canvas-stage").requestFullscreen();
    } catch { announce("Fullscreen unavailable."); }
  });
  document.addEventListener("fullscreenchange", () => {
    $("fullscreen-button").textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
    resizeCanvas();
  });
  document.addEventListener("visibilitychange", () => {
    if (detector) detector.reset();
    state.lastFrame = 0;
    state.accumulator = 0;
  });
  window.addEventListener("pagehide", stopCamera);
  new ResizeObserver(resizeCanvas).observe($("canvas-stage"));
  window.addEventListener("resize", resizeCanvas);
  syncSettingsUI();
  updateCameraUI();
  resizeCanvas();
  requestAnimationFrame(render);
})();
