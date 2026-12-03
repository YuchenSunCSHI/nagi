import { loadRainPaving, paintPaving } from './rain-paving';

export { loadRainPaving };

type Point = { x: number; y: number };
type Bead = Point & { radius: number; shape: number };
type WetPoint = Point & { radius: number; time: number };
type Trace = WetPoint[];
type Runner = Bead & { speed: number; lurch: number; slope: number; heading: number; nextTurn: number; trace: Trace };
type Wipe = { path: Path2D; time: number; segments: number };
type Paving = Awaited<ReturnType<typeof loadRainPaving>>;

const fogReturn = 5.2;
const wipeReturn = 8;
const runnerLimit = 12;
const intensity = 1.7;
const sizeScale = .74 + .26 * intensity;
const flowScale = .60 + .40 * intensity;
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function haze(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, stops: string[]) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  stops.forEach((color, i) => gradient.addColorStop(i / (stops.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function paintPuddles(
  ctx: CanvasRenderingContext2D, reflection: HTMLCanvasElement, width: number, height: number,
  project: (x: number, depth: number) => Point, lampOffset: number, reflectionDepth: number
) {
  const lampPool = reflectionDepth - .018;
  const pools = [
    [-.09, .43, .065, .039],
    [ .15, .55, .082, .049],
    [-.15, .73, .122, .078],
    [ .245, .79, .089, .055],
    [-.195, 1.03, .116, .092],
    [-.012, 1.16, .055, .056],
    [lampOffset / lampPool, lampPool, .139, .118],
    [ .374, .669, .038, .054]
  ];
  const random = randomSequence(617);
  const water = new Path2D();
  for (const [x, depth, stretch, reach] of pools) {
    const phase = random() * Math.PI * 2;
    const contour = (scale: number) => {
      const points = Array.from({ length: 28 }, (_, i) => {
        const t = i / 28 * Math.PI * 2;
        const edge = 1 + .21 * Math.sin(3 * t + phase) + .13 * Math.cos(5 * t - phase) + .06 * Math.sin(9 * t);
        return project(x + Math.cos(t) * edge * stretch * scale,
          depth + Math.sin(t) * edge * reach * scale);
      });
      const path = new Path2D();
      const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) * .5, y: (a.y + b.y) * .5 });
      const start = midpoint(points[points.length - 1], points[0]);
      path.moveTo(start.x, start.y);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const next = midpoint(p, points[(i + 1) % points.length]);
        path.quadraticCurveTo(p.x, p.y, next.x, next.y);
      }
      path.closePath();
      return path;
    };
    ctx.fillStyle = '#141d263b';
    ctx.fill(contour(1.055));
    water.addPath(contour(1));
  }
  ctx.save();
  ctx.clip(water);
  ctx.fillStyle = '#17242b70';
  ctx.fillRect(0, 0, width, height);
  const firstRow = Math.max(0, Math.floor(project(0, .35).y));
  const step = Math.max(1, Math.round(height * .0024));
  const scaleY = reflection.height / height;
  for (let y = firstRow; y < height; y += step) {
    const band = Math.min(step, height - y);
    const depth = (y - firstRow) / (height - firstRow);
    const shift = (Math.sin(y * .23) + .62 * Math.sin(y * .065)) * Math.min(2.8, width * .005) * (.38 + depth);
    ctx.globalAlpha = .78 - depth * .25 + random() * .06;
    ctx.drawImage(reflection, 0, y * scaleY, reflection.width, band * scaleY, shift, y, width, band);
  }
  ctx.globalAlpha = 1;
  for (const [x, depth, stretch, reach] of pools) {
    const middle = project(x - stretch * .19, depth + reach * .06);
    const size = width * stretch * depth * .18;
    for (let i = 1; i <= 3; i++) {
      ctx.strokeStyle = `rgba(157, 184, 192, ${.14 - i * .028})`;
      ctx.lineWidth = Math.max(.45, depth * height * .0009);
      ctx.beginPath();
      ctx.ellipse(middle.x, middle.y, size * i / 2, size * i * height / width * .075, -.025, .24, Math.PI * 1.06);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function paintStreet(ctx: CanvasRenderingContext2D, width: number, height: number, lampX: number, paving: Paving) {
  const horizon = height * .485;
  const lampY = height * .36;
  const vanishingX = width * .49;
  const eye = .39;
  const curb = .405;
  const wall = .59;
  const far = .16;
  const near = 1.52;
  const shopBuilding = 1;
  const shopDepth = .404;
  const project = (x: number, depth: number, z = 0): Point => ({
    x: vanishingX + x * depth * width,
    y: horizon + (eye - z) * depth * height
  });
  const polygon = (points: Point[]) => {
    const path = new Path2D();
    path.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) path.lineTo(point.x, point.y);
    path.closePath();
    return path;
  };
  const fill = (target: CanvasRenderingContext2D, color: string | CanvasGradient, ...points: Point[]) => {
    target.fillStyle = color;
    target.fill(polygon(points));
  };
  const groundPath = (left: number, right: number, z = 0) =>
    polygon([project(left, far, z), project(right, far, z), project(right, near, z), project(left, near, z)]);
  const ground = (color: string | CanvasGradient, left: number, right: number, z = 0) => {
    ctx.fillStyle = color;
    ctx.fill(groundPath(left, right, z));
  };
  function paintSkyline(target: CanvasRenderingContext2D) {
    const sky = target.createLinearGradient(0, 0, width * .23, height);
    sky.addColorStop(0, '#111e2a');
    sky.addColorStop(.51, '#314955');
    sky.addColorStop(.72, '#27343d');
    sky.addColorStop(1, '#101720');
    target.fillStyle = sky;
    target.fillRect(0, 0, width, height);
    haze(target, vanishingX, horizon, width * .45, height * .48, ['#75949a83', '#52738425', '#52738400']);
    const random = randomSequence(311);
    for (let i = 0; i < 10; i++) {
      const x = vanishingX + (.028 * i - .14) * width;
      const roof = horizon - height * (.018 + .12 * random());
      const span = width * (.024 + .04 * random());
      target.fillStyle = i % 2 ? '#3d525d' : '#435964';
      target.fillRect(x, roof, span, project(0, far).y - roof + 1);
      for (let floor = roof + height * .015; floor < horizon + height * .015; floor += height * .026) {
        target.fillStyle = random() < .18 ? '#928670' : '#394d56';
        target.fillRect(x + span * .22, floor, span * .14, height * .009);
        target.fillStyle = '#3d515a';
        target.fillRect(x + span * .59, floor, span * .17, height * .009);
      }
    }
  }

  function pave(left: number, right: number, elevation = 0) {
    paintPaving(ctx, elevation ? paving.sidewalk : paving.road, groundPath(left, right, elevation),
      width, vanishingX, horizon, (eye - elevation) * height, left, right, far, near);
  }

  paintSkyline(ctx);
  const road = ctx.createLinearGradient(0, project(0, far).y, 0, height);
  road.addColorStop(0, '#48565c');
  road.addColorStop(.42, '#2d3e48');
  road.addColorStop(1, '#17232e');
  ground(road, -.66, .66);
  haze(ctx, vanishingX, height * .72, width * .33, height * .26, ['#708b9535', '#60818d14', '#60818d00']);

  const curbTop = .014;
  const footDepth = (lampX - vanishingX) / (width * (width / height < .85 ? .437 : .467));
  const footY = project(0, footDepth, curbTop).y;
  const mirrorY = project(0, footDepth).y;
  const reflectionY = 2 * mirrorY - lampY;

  // Reflect each building at its own ground depth, rather than flipping the whole street frame.
  const reflection = document.createElement('canvas');
  reflection.width = Math.ceil(ctx.canvas.width * .55);
  reflection.height = Math.ceil(ctx.canvas.height * .55);
  const mirror = canvasContext(reflection);
  mirror.setTransform(reflection.width / width, 0, 0, reflection.height / height, 0, 0);
  mirror.save();
  mirror.translate(0, 2 * project(0, far).y);
  mirror.scale(1, -1);
  paintSkyline(mirror);
  mirror.restore();
  for (const side of [-1, 1]) paintFacades(mirror, side, -1);
  haze(mirror, vanishingX, height * .77, width * .40, height * .36, ['#6c818a50', '#6c818a18', '#6c818a00']);
  mirror.save();
  mirror.translate(0, 2 * mirrorY);
  mirror.scale(1, -1);
  paintLamp(mirror);
  mirror.restore();
  haze(mirror, lampX, reflectionY - height * .008, Math.min(width * .095, height * .10), height * .064,
    ['#e7aa768b', '#a16b3a36', '#a16b3a00']);

  pave(-curb, curb);
  ctx.save();
  ctx.clip(groundPath(-curb, curb));
  paintPuddles(ctx, reflection, width, height, project, (lampX - vanishingX) / width, (reflectionY - horizon) / (eye * height));
  ctx.restore();

  for (const side of [-1, 1]) {
    const walk = ctx.createLinearGradient(0, project(0, far).y, 0, height);
    walk.addColorStop(0, '#53636a');
    walk.addColorStop(.55, '#37444b');
    walk.addColorStop(1, '#25343d');
    ground(walk, side * curb, side * .66, curbTop);
    fill(ctx, '#222f38', project(side * curb, far), project(side * curb, near),
      project(side * curb, near, curbTop), project(side * curb, far, curbTop));
    ground('#5a7078', side * curb, side * (curb + .021), curbTop);
    ground('#283944', side * (curb + .023), side * (curb + .029), curbTop);
    const edge = curb + .029;
    pave(side < 0 ? -.66 : edge, side < 0 ? -edge : .66, curbTop);
    if (side > 0) {
      ctx.save();
      ctx.clip(groundPath(curb, .66, curbTop));
      haze(ctx, lampX, footY - height * .006, width * .12, height * .040, ['#e1a15e70', '#a16e4033', '#a16e4000']);
      haze(ctx, lampX + width * .011, footY + height * .002, width * .025, height * .008,
        ['#121a2099', '#121a2036', '#121a2000']);
      const doorstep = project(.55, shopDepth, curbTop);
      haze(ctx, doorstep.x, doorstep.y, width * .055, height * .019, ['#c29d6240', '#9c784423', '#9c784400']);
      ctx.restore();
    }
    paintFacades(ctx, side, 1);
  }

  function paintFacades(target: CanvasRenderingContext2D, side: number, direction: 1 | -1) {
    const random = randomSequence(side < 0 ? 179 : 413);
    const vertex = (x: number, depth: number, z: number) => project(x, depth, z * direction);
    const end = [.32, .51, .76, 1.09];
    let start = far;
    for (let building = 0; building < end.length; building++) {
      const finish = end[building];
      const facade = side * (wall + .012 * ((building + side + 1) % 3));
      const bookshop = side > 0 && building === shopBuilding;
      const rows = bookshop ? 2 : 2 + (building + (side > 0 ? 1 : 0)) % 2;
      const floorHeight = .135 + random() * .023;
      const lintel = bookshop ? .342 : .22;
      const roof = lintel + rows * floorHeight + .015;
      const panel = (color: string | CanvasGradient, a: number, b: number, bottom: number, top: number, x = facade) =>
        fill(target, color, vertex(x, a, bottom), vertex(x, b, bottom), vertex(x, b, top), vertex(x, a, top));
      const masonry = target.createLinearGradient(project(facade, start).x, 0, project(facade, finish).x, 0);
      const tone = 52 - building * 6 + (side > 0 ? 2 : 0);
      masonry.addColorStop(0, `rgb(${tone} ${tone + 15} ${tone + 22})`);
      masonry.addColorStop(1, `rgb(${tone - 7} ${tone + 7} ${tone + 16})`);
      if (direction === 1) fill(target, '#24323b', vertex(facade, start, roof), vertex(facade, finish, roof),
        vertex(side * .82, finish, roof), vertex(side * .82, start, roof));
      fill(target, '#1d2b34', vertex(facade, finish, 0), vertex(side * .82, finish, 0),
        vertex(side * .82, finish, roof), vertex(facade, finish, roof));
      panel(masonry, start, finish, curbTop, roof);
      for (let z = .065; z < roof; z += .039) {
        panel('#b5bec412', start, finish, z, z + .0018);
        for (let j = 0; j < 5; j++) {
          const a = start + (finish - start) * (j + random()) / 5;
          panel('#9aadb012', a, a + .0022, z - .037, z);
        }
      }
      panel('#172731', start, finish, roof - .035, roof - .012);
      panel(bookshop ? '#607278' : '#596d75', start, finish, roof - .012, roof);
      panel('#5a7078', start, finish, lintel - .018, lintel - .008);
      panel('#202e38', start, finish, lintel - .027, lintel - .018);
      if (bookshop) paintBookshop(target, (depth, z) => vertex(facade, depth, z), start, finish);
      const bays = building === 0 || bookshop ? 2 : 3;
      for (let bay = 0; bay < bays; bay++) {
        const step = (finish - start) / bays;
        const a = start + (bay + (bookshop ? .28 : .19)) * step;
        const b = start + (bay + (bookshop ? .70 : .81)) * step;
        const middle = (a + b) / 2;
        const stile = step * .036;
        if (!bookshop) {
          panel('#18262e', a - stile, b + stile, curbTop, lintel - .04);
          panel('#485c66', a, b, .036, lintel - .052);
          panel('#263943', a + stile, b - stile, .05, lintel - .062);
          panel('#182831', middle - stile, middle + stile, .038, lintel - .053);
          panel('#192a33', a, b, .11, .117);
        }
        for (let row = 0; row < rows; row++) {
          const base = lintel + .025 + row * floorHeight;
          const top = base + floorHeight * .63;
          panel('#182730', a - stile, b + stile, base - .009, top + .01);
          panel('#536570', a, b, base, top);
          panel('#21343e', a + stile, b - stile, base + .007, top - .007);
          panel('#2d434d', a + stile, middle, base + .007, top - .007);
          panel('#364954', middle - stile * .5, middle + stile * .5, base, top);
          panel('#344650', a, b, base + (top - base) * .52, base + (top - base) * .52 + .005);
          panel('#657981', a - stile * 2, b + stile * 2, base - .006, base + .001);
        }
      }
      start = finish + .006;
    }
  }

  function paintBookshop(target: CanvasRenderingContext2D, vertex: (depth: number, z: number) => Point, start: number, end: number) {
    const p = (t: number, z: number) => vertex(start + (end - start) * t, z);
    const panel = (color: string | CanvasGradient, a: number, b: number, bottom: number, top: number) =>
      fill(target, color, p(a, bottom), p(b, bottom), p(b, top), p(a, top));
    const arch = (a: number, b: number, bottom: number, spring: number, rise: number) => {
      const path = new Path2D();
      const left = p(a, bottom);
      const mid = (a + b) * .5;
      const curve = (x1: number, z1: number, x2: number, z2: number, x: number, z: number) => {
        const u = p(x1, z1);
        const v = p(x2, z2);
        const w = p(x, z);
        path.bezierCurveTo(u.x, u.y, v.x, v.y, w.x, w.y);
      };
      path.moveTo(left.x, left.y);
      const foot = p(a, spring);
      path.lineTo(foot.x, foot.y);
      curve(a, spring + rise * .57, mid - (b - a) * .28, spring + rise, mid, spring + rise);
      curve(mid + (b - a) * .28, spring + rise, b, spring + rise * .57, b, spring);
      const right = p(b, bottom);
      path.lineTo(right.x, right.y);
      path.closePath();
      return path;
    };
    const stone = arch(.034, .709, .060, .191, .088);
    target.fillStyle = '#777269';
    target.fill(stone);
    target.strokeStyle = '#4c4a43';
    target.lineWidth = Math.max(.5, Math.min(width, height) * .0012);
    target.beginPath();
    for (let i = 0; i <= 8; i++) {
      const angle = i * Math.PI / 8;
      const outer = p(.372 + .333 * Math.cos(angle), .191 + .086 * Math.sin(angle));
      const inner = p(.371 + .282 * Math.cos(angle), .185 + .065 * Math.sin(angle));
      target.moveTo(outer.x, outer.y);
      target.lineTo(inner.x, inner.y);
    }
    target.stroke();
    const glass = arch(.079, .664, .075, .185, .069);
    target.save();
    target.clip(glass);
    const ceiling = p(.39, .254);
    const floor = p(.39, .075);
    const interior = target.createLinearGradient(0, ceiling.y, 0, floor.y);
    interior.addColorStop(0, '#946a45');
    interior.addColorStop(.31, '#c7a06e');
    interior.addColorStop(.77, '#896849');
    interior.addColorStop(1, '#3a3933');
    panel(interior, .05, .70, .062, .267);
    const books = randomSequence(503);
    const leather = ['#463d34', '#6c4938', '#696149', '#494f49', '#a48461', '#554b45'];
    for (const shelf of [.083, .123, .163]) {
      for (let x = .104; x < .634;) {
        const span = .013 + books() * .022;
        const top = shelf + .015 + books() * .015;
        panel(leather[Math.floor(books() * leather.length)], x, x + span, shelf, top);
        if (span > .024) panel('#b894695e', x + .004, x + span - .004, top - .006, top - .004);
        x += span + .006 + books() * .012;
      }
      panel('#382e29', .081, .662, shelf - .005, shelf);
    }
    panel('#4b382d', .358, .384, .072, .258);
    panel('#544033', .071, .671, .181, .187);
    panel('#dbbe921e', .58, .62, .076, .258);
    target.restore();
    target.strokeStyle = '#463a30';
    target.lineWidth = Math.max(.7, Math.min(width, height) * .0023);
    target.stroke(glass);
    panel('#222b30', .047, .697, .054, .069);
    panel('#8b7b68', .034, .709, .069, .075);

    target.fillStyle = '#706b62';
    target.fill(arch(.732, .963, .016, .188, .069));
    target.fillStyle = '#312d2a';
    target.fill(arch(.756, .942, .018, .185, .053));
    panel('#463832', .778, .919, .039, .133);
    panel('#252d30', .784, .914, .149, .203);
    panel('#806548', .890, .913, .105, .111);

    panel('#25252a', .050, .956, .281, .323);
    panel('#665044', .053, .951, .288, .326);
    panel('#857264', .063, .941, .322, .326);
    panel('#433732', .061, .428, .294, .297);
    panel('#9b786053', .658, .941, .301, .303);
    const a = p(.068, .291);
    const b = p(.934, .291);
    const top = p(.068, .322);
    target.save();
    target.transform((b.x - a.x) / 120, (b.y - a.y) / 120, 0, (a.y - top.y) / 28, a.x, a.y);
    target.font = 'bold 22px Georgia, serif';
    target.textAlign = 'center';
    target.textBaseline = 'alphabetic';
    target.fillStyle = '#d1b894';
    target.fillText('BOOKS', 60, -6, 90);
    target.restore();
    const wear = randomSequence(91);
    for (let i = 0; i < 13; i++) {
      const x = .074 + wear() * .81;
      const z = .29 + wear() * .031;
      panel(i % 3 === 0 ? '#3d332f6e' : '#70594c7a', x, x + .012 + wear() * .045, z, z + .0013);
    }
  }

  haze(ctx, vanishingX, horizon, width * .29, height * .19, ['#7e99a464', '#7b959326', '#7b959300']);
  paintLamp(ctx);

  function paintLamp(target: CanvasRenderingContext2D) {
    const size = Math.min(height * .0215, width * .041);
    haze(target, lampX, lampY + size * .5, height * .26, height * .21, ['#b7845450', '#9f794c24', '#9f794c00']);
    haze(target, lampX, lampY + size * .39, size * 4.8, size * 3.6, ['#ffca85a8', '#dda06156', '#e3965200']);

    target.save();
    target.translate(lampX, lampY);
    target.scale(size, size);
    const base = (footY - lampY) / size;
    const iron = target.createLinearGradient(-.36, 0, .36, 0);
    iron.addColorStop(0, '#171e24');
    iron.addColorStop(.29, '#54554e');
    iron.addColorStop(.43, '#343938');
    iron.addColorStop(.69, '#151c21');
    iron.addColorStop(1, '#202a30');
    fill(target, iron,
      { x: -.11, y: .64 }, { x: .11, y: .64 },
      { x: .19, y: base - 1.12 }, { x: -.19, y: base - 1.12 });
    fill(target, iron,
      { x: -.19, y: base - 1.38 }, { x: .19, y: base - 1.38 }, { x: .28, y: base - .87 },
      { x: .30, y: base - .18 }, { x: -.30, y: base - .18 }, { x: -.28, y: base - .87 });
    target.fillStyle = '#141d23';
    target.fillRect(-.39, base - .22, .78, .22);
    target.fillStyle = '#686258';
    target.fillRect(-.29, base - 1.05, .58, .075);
    target.fillRect(-.39, base - .22, .78, .055);

    const arm = (side: number) => {
      target.beginPath();
      target.moveTo(0, 2.25);
      target.bezierCurveTo(.47 * side, 2.25, 1.13 * side, 1.99, 1.13 * side, 1.28);
    };
    for (const side of [-1, 1]) {
      arm(side);
      target.strokeStyle = '#191f22';
      target.lineWidth = .16;
      target.stroke();
      target.save();
      target.translate(0, -.048);
      arm(side);
      target.strokeStyle = '#9b8060';
      target.lineWidth = .062;
      target.stroke();
      target.restore();
    }
    target.fillStyle = '#77715e';
    target.fillRect(-.18, 1.88, .36, .12);
    target.fillRect(-.19, 2.21, .38, .11);
    const globe = (x: number, y: number, r: number) => {
      haze(target, x, y, r * 2.05, r * 1.85, ['#ffcb8f80', '#e6a97034', '#e6a97000']);
      target.fillStyle = '#292a27';
      target.beginPath();
      target.ellipse(x, y + r * .93, r * .49, r * .19, 0, 0, Math.PI * 2);
      target.fill();
      const glass = target.createRadialGradient(x - r * .26, y - r * .3, r * .10, x, y, r);
      glass.addColorStop(0, '#fffbed');
      glass.addColorStop(.42, '#fff1cb');
      glass.addColorStop(.76, '#eab879');
      glass.addColorStop(.94, '#ab7b4f');
      glass.addColorStop(1, '#786147');
      target.fillStyle = glass;
      target.beginPath();
      target.arc(x, y, r, 0, Math.PI * 2);
      target.fill();
      target.strokeStyle = '#fff4d29e';
      target.lineWidth = r * .055;
      target.beginPath();
      target.arc(x, y, r * .82, Math.PI * 1.02, Math.PI * 1.51);
      target.stroke();
    };
    globe(-1.13, .72, .62);
    globe(1.13, .72, .62);
    globe(0, 0, 1);
    target.restore();
  }

  ctx.save();
  ctx.translate(width * .51, height * .43);
  ctx.scale(width * .74, height * .83);
  const vignette = ctx.createRadialGradient(0, 0, .28, 0, 0, 1);
  vignette.addColorStop(0, '#090e1600');
  vignette.addColorStop(.63, '#090e1612');
  vignette.addColorStop(1, '#090e16cb');
  ctx.fillStyle = vignette;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function canvasContext(canvas: HTMLCanvasElement, alpha = false) {
  const context = canvas.getContext('2d', { alpha });
  if (!context) throw new Error('Rain scene requires a 2D canvas');
  return context;
}

function makeGrain(ctx: CanvasRenderingContext2D) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 160;
  const tileContext = tile.getContext('2d');
  if (!tileContext) return null;
  const image = tileContext.createImageData(tile.width, tile.height);
  const random = randomSequence(107);
  for (let i = 0; i < image.data.length; i += 4) {
    const tone = random() < .5 ? 7 : 203;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = tone;
    image.data[i + 3] = random() * 5;
  }
  tileContext.putImageData(image, 0, 0);
  return ctx.createPattern(tile, 'repeat');
}

export function createRain(canvas: HTMLCanvasElement, paving: Paving) {
  const context = canvasContext(canvas);
  const street = document.createElement('canvas');
  const streetContext = canvasContext(street);
  const fog = document.createElement('canvas');
  const fogContext = canvasContext(fog);
  const dew = document.createElement('canvas');
  const dewContext = canvasContext(dew, true);
  const wet = document.createElement('canvas');
  const wetContext = canvasContext(wet, true);
  const lens = document.createElement('canvas');
  lens.width = 72;
  lens.height = 86;
  const lensContext = canvasContext(lens, true);
  const lensImage = lensContext.createImageData(lens.width, lens.height);
  const grain = makeGrain(fogContext);
  let streetPixels: Uint8ClampedArray;

  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let unit = 1;
  let lampX = 0;
  const rainSeed = Math.floor(Math.random() * 0x100000000);
  let random = randomSequence(rainSeed);
  let beads: Bead[] = [];
  let runners: Runner[] = [];
  let traces: Trace[] = [];
  const wipes: Wipe[] = [];
  let drag: { id: number; point: Point } | undefined;
  let nextSlide = 0;
  let nextBead = 0;
  let nextCoalescence = 0;
  let dewAt = -Infinity;
  let time = 0;
  let frame = 0;
  let last = 0;

  function maxRadius() {
    return 7.6 * unit * sizeScale;
  }

  function makeBead(x = random() * width, y = random() * height): Bead {
    return { x, y, radius: (.49 + random() ** 3.2 * 4.9) * unit * sizeScale, shape: random() };
  }

  function slideLimit(bead: Bead) {
    const size = bead.radius / unit;
    return (5 + size * size * 4.1) * (.66 + bead.shape * .79) * unit * flowScale;
  }

  function initialBeads() {
    return Math.min(1350, Math.round(Math.min(850, width * height / (1120 * unit * unit)) * intensity));
  }

  function initialRunners() {
    return Math.round(clamp(Math.round(width * height / 95000), 4, 8) * intensity ** .75);
  }

  function startSlide(bead: Bead, swept = 0) {
    const trace: Trace = [];
    const heading = (random() - .5) * .27;
    if (swept > 0) {
      const curve = (random() - .5) * .29;
      for (let distance = swept; distance > 0; distance -= 4 * unit) {
        const progress = 1 - distance / swept;
        const x = bead.x - heading * distance + curve * distance * progress;
        trace.push({ x, y: bead.y - distance, radius: bead.radius * (.72 + progress * .28), time: time - 3.2 * (1 - progress) });
      }
      beads = beads.filter(other => other.y < bead.y - swept || other.y > bead.y + bead.radius
        || !trace.some(point => Math.hypot(point.x - other.x, point.y - other.y) < bead.radius * .63 + other.radius * .5));
    }
    trace.push({ ...bead, time });
    runners.push({
      ...bead, speed: slideLimit(bead) * (swept ? .48 : .12), lurch: 0,
      slope: heading, heading, nextTurn: time + .18 + random() * 1.8, trace
    });
    traces.push(trace);
    dewAt = -Infinity;
  }

  function resize() {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    const scale = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(1400000 / (w * h)));
    if (w === width && h === height && scale === pixelRatio) return;
    width = w;
    height = h;
    pixelRatio = scale;
    unit = Math.min(1.45, Math.max(.75, h / 680));
    lampX = width * (width / height < .85 ? .64 : .69);
    for (const layer of [canvas, street, fog, dew, wet]) {
      layer.width = Math.max(1, Math.round(width * scale));
      layer.height = Math.max(1, Math.round(height * scale));
    }
    streetContext.setTransform(scale, 0, 0, scale, 0, 0);
    fogContext.setTransform(scale, 0, 0, scale, 0, 0);
    dewContext.setTransform(scale, 0, 0, scale, 0, 0);
    wetContext.setTransform(scale, 0, 0, scale, 0, 0);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    paintStreet(streetContext, width, height, lampX, paving);
    streetPixels = streetContext.getImageData(0, 0, street.width, street.height).data;
    fogContext.drawImage(street, 0, 0, width, height);
    fogContext.filter = `blur(${14 * unit * scale}px)`;
    fogContext.drawImage(street, 0, 0, width, height);
    fogContext.filter = 'none';
    fogContext.globalAlpha = .055;
    fogContext.drawImage(street, 0, 0, width, height);
    fogContext.globalAlpha = 1;
    fogContext.fillStyle = '#69889424';
    fogContext.fillRect(0, 0, width, height);
    haze(fogContext, lampX, height * .36, height * .37, height * .25, ['#ab967a20', '#ad9a7514', '#ad9a7500']);
    haze(fogContext, width * .32, height * .54, width * .56, height * .46, ['#7c9dae20', '#67899813', '#67899800']);
    if (grain) {
      fogContext.fillStyle = grain;
      fogContext.fillRect(0, 0, width, height);
    }
    random = randomSequence(rainSeed);
    const count = initialBeads();
    beads = Array.from({ length: count }, () => makeBead());
    for (let i = 0; i < Math.min(22, count / 14); i++) {
      const x = random() * width;
      const y = random() * height;
      for (let j = 0; j < 8; j++) {
        beads.push({
          x: x + (random() - random()) * 54 * unit,
          y: y + (random() - random()) * 75 * unit,
          radius: (.42 + random() ** 2 * 1.15) * unit * sizeScale,
          shape: random()
        });
      }
    }
    runners = [];
    traces = [];
    wipes.length = 0;
    dewAt = -Infinity;
    time = 0;
    nextSlide = .6 / intensity;
    nextBead = .15 / intensity;
    nextCoalescence = .12;
    const initial = initialRunners();
    const sizes = Array.from({ length: initial }, (_, i) => 1.25 + 4.45 * (i + random()) / initial);
    for (let i = 0; i < initial; i++) {
      const x = width * (.05 + .9 * (i + random()) / initial);
      const y = height * (.15 + random() * .69);
      const [size] = sizes.splice(Math.floor(random() * sizes.length), 1);
      const bead = { ...makeBead(x, y), radius: size * unit * sizeScale };
      startSlide(bead, Math.min(y, slideLimit(bead) * (.36 + random())));
    }
  }

  function absorb(drop: Bead, bead: Bead) {
    const volume = drop.radius ** 3;
    const added = bead.radius ** 3;
    const mix = added / (volume + added);
    drop.x += (bead.x - drop.x) * mix * .56;
    drop.radius = Math.min(maxRadius(), Math.cbrt(volume + added));
    return mix;
  }

  function coalesceBeads() {
    const cell = Math.max(12 * unit, maxRadius() * 1.44);
    const columns = Math.ceil(width / cell) + 10;
    const buckets = new Map<number, Bead[]>();
    let remaining = 0;
    for (const bead of beads) {
      const column = Math.floor(bead.x / cell);
      const index = Math.floor(bead.y / cell) * columns + column;
      let neighbor: Bead | undefined;
      for (let y = -1; y <= 1 && !neighbor; y++) {
        for (let x = -1; x <= 1 && !neighbor; x++) {
          neighbor = buckets.get(index + y * columns + x)?.find(other =>
            Math.hypot(bead.x - other.x, bead.y - other.y) < (bead.radius + other.radius) * .72);
        }
      }
      if (neighbor) {
        const mix = absorb(neighbor, bead);
        neighbor.y += (bead.y - neighbor.y) * mix * .56;
        dewAt = -Infinity;
      } else {
        const bucket = buckets.get(index);
        if (bucket) bucket.push(bead);
        else buckets.set(index, [bead]);
        beads[remaining++] = bead;
      }
    }
    beads.length = remaining;
  }

  function advance(dt: number) {
    time += dt;
    while (wipes.length && time - wipes[0].time >= wipeReturn) wipes.shift();
    for (const trace of traces) {
      while (trace.length > 0 && time - trace[0].time > fogReturn) trace.shift();
    }
    nextSlide -= dt;
    if (nextSlide <= 0) {
      if (runners.length < Math.min(18, Math.ceil(runnerLimit * intensity ** .65))) {
        const index = beads.findIndex(bead =>
          bead.radius > (1.13 + bead.shape) * unit * sizeScale && bead.y < height * .76 && random() < .008);
        const bead = index === -1
          ? { ...makeBead(random() * width, random() * height * .6), radius: (1.5 + random() ** 1.6 * 4.2) * unit * sizeScale }
          : beads.splice(index, 1)[0];
        startSlide(bead);
      }
      nextSlide = (.46 + random() * .91) / intensity;
    }
    nextBead -= dt;
    if (nextBead <= 0) {
      if (beads.length < Math.min(1350, Math.min(1000, width * height / (950 * unit * unit)) * intensity)) {
        beads.push(makeBead());
      }
      nextBead = (.03 + random() * .125) / intensity;
    }
    const creepScale = unit * flowScale;
    for (let i = beads.length - 1; i >= 0; i--) {
      const bead = beads[i];
      const size = bead.radius / unit;
      const pulse = .5 + .5 * Math.sin(bead.y / unit * .09 + bead.shape * 38 + time * (1.6 + bead.shape * 1.2));
      const creep = (.65 + size * 1.5 + size * size * .29) * (.51 + pulse * pulse * .83) * creepScale;
      bead.y += dt * creep;
      bead.x += dt * creep * .13 * Math.sin(bead.y / unit * .066 + bead.shape * 53);
      if (bead.y > height + bead.radius * 2) beads.splice(i, 1);
    }
    if (time >= nextCoalescence) {
      nextCoalescence = time + .13;
      coalesceBeads();
    }
    for (const drop of runners) {
      const previousY = drop.y;
      const size = drop.radius / unit;
      const limit = slideLimit(drop);
      drop.speed += (limit - drop.speed) * (1 - Math.exp(-dt * (.55 + size * .39)));
      const pulse = .5 + .5 * Math.sin(drop.y / unit * .10 + drop.shape * 29 + time * (.9 + drop.shape));
      const distance = drop.speed * dt * (.41 + pulse * pulse * .68);
      if (time >= drop.nextTurn) {
        drop.heading = (random() - .5) * .29;
        drop.nextTurn = time + .15 + random() * 1.3;
      }
      drop.slope += (drop.heading - drop.slope) * (1 - Math.exp(-dt * 3.2));
      drop.y += distance;
      drop.x += drop.slope * distance;
      drop.lurch *= Math.exp(-dt * 6);
      for (let i = beads.length - 1; i >= 0; i--) {
        const bead = beads[i];
        const range = (drop.radius + bead.radius) * .79;
        const dx = (drop.x - bead.x) * 1.2;
        const dy = bead.y - clamp(bead.y, previousY, drop.y);
        if (dx * dx + dy * dy < range * range) {
          merge(drop, bead);
          beads.splice(i, 1);
          dewAt = -Infinity;
        }
      }
    }
    for (let i = runners.length - 1; i > 0; i--) {
      const a = runners[i];
      for (let j = i - 1; j >= 0; j--) {
        const b = runners[j];
        if (Math.hypot(a.x - b.x, (a.y - b.y) * .7) >= (a.radius + b.radius) * .66) continue;
        const lower = a.y >= b.y ? a : b;
        merge(lower, lower === a ? b : a);
        runners.splice(lower === a ? j : i, 1);
        break;
      }
    }
    for (const drop of runners) {
      const last = drop.trace[drop.trace.length - 1];
      if (!last || drop.y - last.y > 4 * unit) drop.trace.push({ x: drop.x, y: drop.y, radius: drop.radius, time });
    }
    runners = runners.filter(drop => drop.y < height + 12 * unit);
    traces = traces.filter(trace => trace.length > 0);
  }

  function merge(drop: Runner, bead: Bead) {
    const side = Math.sign(bead.x - drop.x);
    const mix = absorb(drop, bead);
    drop.slope += side * mix * .19;
    drop.speed *= 1 - mix * .29;
    drop.lurch = Math.min(1, drop.lurch + mix * 1.45);
  }

  function paintBead(ctx: CanvasRenderingContext2D, bead: Bead, runner?: Runner) {
    const { x, y, radius, shape } = bead;
    const scale = pixelRatio;
    if (x + radius * 2 < 0 || x - radius * 2 > width || y + radius * 2 < 0 || y - radius * 2 > height) return;
    const cx = x * scale;
    const cy = y * scale;
    const r = radius * scale;
    const stretch = runner
      ? clamp(1.11 + runner.speed / (300 * unit) - runner.lurch * .38, .92, 1.73)
      : .76 + shape * .37;
    const ry = r * stretch;
    const lean = (shape - .5) * (runner ? .45 : .24) + (runner?.lurch ?? 0) * (shape - .5) * .65;
    const left = Math.floor(cx - r * 1.55 - 1);
    const top = Math.floor(cy - ry - 1);
    const w = Math.ceil(cx + r * 1.55 + 1) - left;
    const h = Math.ceil(cy + ry + 1) - top;
    const output = lensImage.data;
    const bend = r * (9 + shape * 5) + height * scale * .013;
    const sw = street.width;
    const sh = street.height;
    const column = sw > 1 ? 4 : 0;
    const row = sh > 1 ? sw * 4 : 0;
    const dxLight = (lampX - x) / (height * .24);
    const dyLight = (.36 * height - y) / (height * .24);
    const gloom = 1 / (1 + dxLight * dxLight + dyLight * dyLight);
    const angle = Math.atan2(dyLight, dxLight);
    const lightX = Math.cos(angle);
    const lightY = Math.sin(angle);
    for (let j = 0; j < h; j++) {
      const v = (top + j + .5 - cy) / ry;
      const pinch = runner ? 1 + .21 * v - .11 * Math.sin(v * 3.8) : 1 + (shape - .4) * .27 * v;
      for (let i = 0; i < w; i++) {
        const u = ((left + i + .5 - cx) / r - lean * v) / pinch;
        const d2 = u * u + v * v;
        const index = (j * lensImage.width + i) * 4;
        const coverage = clamp((1 - Math.sqrt(d2)) * r + .48, 0, 1);
        output[index + 3] = 255 * coverage;
        if (coverage === 0) continue;

        // A varying surface normal bends the view more strongly toward the rim.
        const nz = Math.sqrt(Math.max(.04, 1 - d2));
        const offset = bend / (.69 + nz * .62);
        const sx = clamp(cx + u * (r - offset), 0, sw - 1.01);
        const sy = clamp(cy + v * (ry - offset), 0, sh - 1.01);
        const ix = Math.floor(sx);
        const iy = Math.floor(sy);
        const px = sx - ix;
        const py = sy - iy;
        const k = (iy * sw + ix) * 4;
        const edge = clamp(d2 * d2, 0, 1);
        const shade = 1 - .27 * edge + .13 * v;
        const glint = Math.max(0, .86 * v - .5 * u) ** 5 * edge * 123;
        const lamp = Math.max(0, u * lightX + v * lightY) ** 9 * edge * gloom * 64;
        for (let channel = 0; channel < 3; channel++) {
          const a = streetPixels[k + channel] * (1 - px) + streetPixels[k + column + channel] * px;
          const b = streetPixels[k + row + channel] * (1 - px) + streetPixels[k + row + column + channel] * px;
          output[index + channel] = shade * (a + (b - a) * py) + glint + lamp * (1 - channel * .24) + (1 - edge) * 4;
        }
      }
    }
    lensContext.putImageData(lensImage, 0, 0, 0, 0, w, h);
    ctx.drawImage(lens, 0, 0, w, h, left / scale, top / scale, w / scale, h / scale);
  }

  function wipeRadius() {
    return clamp(Math.min(width, height) * .064, 27, 55);
  }

  function wipe(from: Point, to: Point) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length2 = dx * dx + dy * dy;
    const radius = wipeRadius();
    const survives = (drop: Bead) => {
      const offsetX = drop.x - from.x;
      const offsetY = drop.y - from.y;
      const step = clamp((offsetX * dx + offsetY * dy) / length2, 0, 1);
      return (offsetX - step * dx) ** 2 + (offsetY - step * dy) ** 2 > (radius * .88 + drop.radius * .3) ** 2;
    };
    beads = beads.filter(survives);
    runners = runners.filter(survives);
    dewAt = -Infinity;
    let mark = wipes[wipes.length - 1];
    if (!mark || time - mark.time > .09 || mark.segments === 24) {
      mark = { path: new Path2D(), time, segments: 0 };
      wipes.push(mark);
      if (wipes.length > 96) wipes.shift();
    }
    mark.path.moveTo(from.x, from.y);
    mark.path.lineTo(to.x, to.y);
    mark.segments++;
    if (!frame) draw();
  }

  function draw() {
    // Slow droplets move subpixel distances; refresh their refraction less often than the runners.
    if (time - dewAt >= 1 / 15) {
      dewAt = time;
      dewContext.clearRect(0, 0, width, height);
      for (const bead of beads) paintBead(dewContext, bead);
    }
    const ctx = context;
    ctx.drawImage(fog, 0, 0, width, height);
    wetContext.clearRect(0, 0, width, height);
    wetContext.lineCap = 'round';
    wetContext.strokeStyle = '#fff';
    for (const trace of traces) {
      const runner = runners.find(drop => drop.trace === trace);
      const points = runner ? [...trace, { ...runner, time }] : trace;
      for (let i = 1; i < points.length; i++) {
        const to = points[i];
        const from = points[i - 1];
        const open = clamp(1 - (time - (from.time + to.time) * .5) / fogReturn, 0, 1);
        const regain = open * open * (3 - 2 * open);
        const lit = 1 - clamp(Math.hypot(to.x - lampX, to.y - height * .36) / (height * .26), 0, 1);
        wetContext.globalAlpha = regain * (.56 + .4 * lit);
        wetContext.lineWidth = to.radius * (.37 + regain * .83) * (.81 + .19 * Math.sin(to.y / unit * .18));
        wetContext.beginPath();
        wetContext.moveTo(from.x, from.y);
        wetContext.lineTo(to.x, to.y);
        wetContext.stroke();
      }
    }
    const diameter = wipeRadius() * 2;
    for (const mark of wipes) {
      const remaining = clamp((wipeReturn - (time - mark.time)) / (wipeReturn - .85), 0, 1);
      const clarity = remaining * remaining * (3 - 2 * remaining);
      wetContext.globalAlpha = clarity * .14;
      wetContext.lineWidth = diameter;
      wetContext.stroke(mark.path);
      wetContext.globalAlpha = clarity * .44;
      wetContext.lineWidth = diameter * .90;
      wetContext.stroke(mark.path);
      wetContext.globalAlpha = clarity;
      wetContext.lineWidth = diameter * .76;
      wetContext.stroke(mark.path);
    }
    // The mask reveals the clear street itself; as it fades, the fog closes over it.
    wetContext.globalAlpha = 1;
    wetContext.globalCompositeOperation = 'source-in';
    wetContext.drawImage(street, 0, 0, width, height);
    wetContext.globalCompositeOperation = 'source-over';
    ctx.filter = `blur(${.48 * unit * pixelRatio}px)`;
    ctx.drawImage(wet, 0, 0, width, height);
    ctx.filter = 'none';
    ctx.drawImage(dew, 0, 0, width, height);
    for (const drop of runners) paintBead(ctx, drop, drop);
  }

  function tick(now: number) {
    if (now - last >= 1000 / 32) {
      advance(Math.min(.05, (now - last) / 1000));
      last = now;
      draw();
    }
    frame = requestAnimationFrame(tick);
  }

  function pause() {
    endDrag();
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function pointAt(event: PointerEvent): Point {
    const rect = canvas.getBoundingClientRect();
    return { x: clamp(event.clientX - rect.left, 0, width), y: clamp(event.clientY - rect.top, 0, height) };
  }

  function moveDrag(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    const to = pointAt(event);
    if (Math.hypot(to.x - drag.point.x, to.y - drag.point.y) < 2) return;
    wipe(drag.point, to);
    drag.point = to;
  }

  function endDrag(event?: PointerEvent) {
    if (!drag || (event && drag.id !== event.pointerId)) return;
    const { id } = drag;
    drag = undefined;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag || context.isContextLost?.()) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, point: pointAt(event) };
  });
  canvas.addEventListener('pointermove', moveDrag);
  canvas.addEventListener('pointerup', event => {
    moveDrag(event);
    endDrag(event);
  });
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

  return {
    show(animate: boolean) {
      pause();
      if (context.isContextLost?.()) return;
      resize();
      draw();
      if (animate) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
    pause,
    reset() { width = 0; }
  };
}
