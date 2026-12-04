/**
 * « Scan » d'une photo de carte prise au téléphone : la carte est repérée dans l'image, mise à plat (perspective
 * corrigée) et recadrée au format d'une carte (63 × 88 mm) avec une marge de fond autour d'elle, pour que ses bords et
 * ses angles restent visibles : c'est sur eux qu'un acheteur juge l'état.
 * Le repérage se fait dans le navigateur avec OpenCV, chargé seulement au premier besoin (plusieurs Mo). Si la carte
 * n'est pas trouvée, la photo d'origine est gardée telle quelle, et le cadrage peut se faire à la main
 * (`cropCardPhoto`, composant `CropEditor`).
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- OpenCV.js n'a pas de types utiles ici */
type Cv = any;
type Mat = any;
export interface Point { x: number; y: number }

/** Proportion d'une carte : largeur ÷ hauteur. */
export const CARD_RATIO = 63 / 88;
/** En dessous, l'image est trop petite pour qu'un recadrage ait un sens (icônes, images de test). */
const MIN_EDGE = 300;
/** Taille de travail pour la détection : assez pour des bords nets, assez petit pour aller vite sur un téléphone. */
const DETECT_EDGE = 900;
/** Hauteur maximale de la carte redressée. */
const OUTPUT_HEIGHT = 1400;

/*
 * OpenCV.js est servi tel que publié (13 Mo, wasm compris), comme ressource statique : le regrouper avec le reste du
 * code le gonflait à 24,5 Mo, le bundler réécrivant en séquences d'échappement le wasm qu'il contient (#178).
 * `new URL(…, import.meta.url)` fait copier le fichier au build sous un nom haché, donc mis en cache pour de bon.
 */
const OPENCV_URL = new URL("@techstark/opencv-js/dist/opencv.js", import.meta.url).href;

/** Charge un script classique ; OpenCV.js s'y déclare dans `globalThis.cv`. */
function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`chargement de ${src} impossible`));
    };
    document.head.appendChild(script);
  });
}

/*
 * Le module OpenCV est un objet « thenable » (Emscripten) : le rendre tel quel depuis une promesse ferait appeler sa
 * méthode `then`, qui échoue dans le navigateur. Il circule donc emballé dans `{ cv }`.
 */
let loading: Promise<{ cv: Cv }> | null = null;
export function loadOpenCv(): Promise<{ cv: Cv }> {
  return (loading ??= loadScript(OPENCV_URL).then(async () => {
    const candidate = (globalThis as { cv?: any }).cv;
    if (!candidate) throw new Error("OpenCV.js chargé sans déclarer cv");
    if (candidate instanceof Promise) return { cv: await candidate };
    if (!candidate.Mat) {
      await new Promise<void>((resolve) => {
        candidate.onRuntimeInitialized = () => resolve();
      });
    }
    return { cv: candidate };
  }).catch((e) => {
    loading = null;
    throw e;
  }));
}

/**
 * Charge OpenCV en tâche de fond, quand le navigateur est libre : sur l'écran d'ajout, il est prêt avant la première
 * photo (quelques Mo, gardés ensuite en cache par le navigateur).
 */
export function preloadOpenCv() {
  if (typeof window === "undefined") return;
  const start = () => void loadOpenCv().catch(() => undefined);
  if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 4000 });
  else setTimeout(start, 1500);
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export type Quad = [Point, Point, Point, Point];

/** Coins dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche. */
export function orderCorners(points: Point[]): Quad {
  const bySum = [...points].sort((a, b) => a.x + a.y - (b.x + b.y));
  const byDiff = [...points].sort((a, b) => a.y - a.x - (b.y - b.x));
  return [bySum[0]!, byDiff[0]!, bySum[3]!, byDiff[3]!];
}

function polygonArea(p: Point[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/**
 * Un quadrilatère plausible pour une carte vue en photo : assez grand, aux proportions de carte, et à l'intérieur de
 * l'image (le cadre de la photo, aux proportions proches d'une carte, ne doit jamais être pris pour elle).
 */
function plausible(quad: Quad, imageWidth: number, imageHeight: number): boolean {
  const imageArea = imageWidth * imageHeight;
  const margin = Math.max(imageWidth, imageHeight) * 0.008;
  if (quad.some((p) => p.x < margin || p.y < margin || p.x > imageWidth - margin || p.y > imageHeight - margin)) return false;
  const [tl, tr, br, bl] = quad;
  const width = (distance(tl, tr) + distance(bl, br)) / 2;
  const height = (distance(tl, bl) + distance(tr, br)) / 2;
  const ratio = Math.min(width, height) / Math.max(width, height);
  // Une carte vaut 0,716 ; la perspective d'une photo un peu de biais l'écarte de quelques dixièmes.
  if (ratio < 0.52 || ratio > 0.92) return false;
  const area = polygonArea(quad);
  if (area < imageArea * 0.08 || area > imageArea * 0.995) return false;
  // Côtés opposés de longueurs comparables : écarte les trapèzes trop déformés (reflets, ombres).
  const sides = [distance(tl, tr), distance(tr, br), distance(br, bl), distance(bl, tl)];
  return sides[0]! / sides[2]! < 1.6 && sides[2]! / sides[0]! < 1.6 && sides[1]! / sides[3]! < 1.6 && sides[3]! / sides[1]! < 1.6;
}

/** Droite `nx·x + ny·y = d`, de normale unitaire. */
interface Line { nx: number; ny: number; d: number }

const lineThrough = (a: Point, b: Point): Line => {
  const length = distance(a, b) || 1;
  const nx = (b.y - a.y) / length, ny = (a.x - b.x) / length;
  return { nx, ny, d: nx * a.x + ny * a.y };
};

function intersection(a: Line, b: Line): Point | null {
  const det = a.nx * b.ny - a.ny * b.nx;
  if (Math.abs(det) < 1e-6) return null;
  return { x: (a.d * b.ny - a.ny * b.d) / det, y: (a.nx * b.d - a.d * b.nx) / det };
}

/** Angle entre deux droites, de 0 (parallèles) à π/2. */
const angleBetween = (a: Line, b: Line) => Math.acos(Math.min(1, Math.abs(a.nx * b.nx + a.ny * b.ny)));

/** Part d'un côté (hors coins) le long de laquelle court le contour : 1 quand tout le côté est bordé. */
const SIDE_BINS = 28;
function sideCoverage(points: Float32Array, a: Point, b: Point, tolerance: number): number {
  const length = distance(a, b);
  if (length < 1) return 0;
  const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
  const seen = new Uint8Array(SIDE_BINS);
  for (let i = 0; i < points.length; i += 2) {
    const px = points[i]! - a.x, py = points[i + 1]! - a.y;
    const t = (px * ux + py * uy) / length;
    if (t < 0.08 || t > 0.92 || Math.abs(px * uy - py * ux) > tolerance) continue;
    seen[Math.min(SIDE_BINS - 1, Math.floor(((t - 0.08) / 0.84) * SIDE_BINS))] = 1;
  }
  let covered = 0;
  for (const bin of seen) covered += bin;
  return covered / SIDE_BINS;
}

/** Couverture des quatre côtés par le contour : la plus faible et la moyenne. */
function quadCoverage(points: Float32Array, quad: Quad, tolerance: number): { min: number; mean: number } {
  let min = 1, sum = 0;
  for (let i = 0; i < 4; i++) {
    const c = sideCoverage(points, quad[i]!, quad[(i + 1) % 4]!, tolerance);
    min = Math.min(min, c);
    sum += c;
  }
  return { min, mean: sum / 4 };
}

/**
 * Droite des moindres carrés (distances perpendiculaires) passant au mieux par les points du contour qui longent le
 * côté a→b, coins exclus : un coin arrondi ou un doigt posé dessus ne la dévie pas. Null s'il y a trop peu de points.
 */
function fitSide(points: Float32Array, a: Point, b: Point, tolerance: number): Line | null {
  const length = distance(a, b);
  if (length < 1) return null;
  const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i]!, y = points[i + 1]!;
    const px = x - a.x, py = y - a.y;
    const t = (px * ux + py * uy) / length;
    if (t < 0.1 || t > 0.9 || Math.abs(px * uy - py * ux) > tolerance) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  if (n < 12) return null;
  const mx = sx / n, my = sy / n;
  const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
  // Direction principale du nuage de points ; la normale de la droite lui est perpendiculaire.
  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const nx = -Math.sin(theta), ny = Math.cos(theta);
  return { nx, ny, d: nx * mx + ny * my };
}

/** Resserre un quadrilatère approché sur le contour : chaque côté devient la droite ajustée, les coins leurs croisements. */
function refineQuad(points: Float32Array, quad: Quad, size: number): Quad {
  let current = quad;
  for (const tolerance of [size * 0.02, size * 0.008]) {
    const lines = current.map((p, i) => fitSide(points, p, current[(i + 1) % 4]!, tolerance) ?? lineThrough(p, current[(i + 1) % 4]!));
    const corners = lines.map((line, i) => intersection(lines[(i + 3) % 4]!, line));
    if (corners.some((c) => !c)) break;
    current = corners as Quad;
  }
  return current;
}

interface Candidate { quad: Quad; area: number; coverage: number }

/** Droites dominantes d'un contour (transformée de Hough), les plus appuyées d'abord, doublons fusionnés. */
function contourLines(cv: Cv, outline: Mat, minVotes: number): Line[] {
  const found = new cv.Mat();
  const lines: (Line & { rho: number; theta: number })[] = [];
  try {
    cv.HoughLines(outline, found, 1, Math.PI / 180, minVotes, 0, 0, 0, Math.PI);
    for (let i = 0; i < found.rows && lines.length < 10; i++) {
      const rho = found.data32F[i * 2]!, theta = found.data32F[i * 2 + 1]!;
      // Une même droite s'écrit (rho, theta) ou (−rho, theta ± π).
      const duplicate = lines.some((l) => {
        const dTheta = Math.abs(l.theta - theta);
        return (dTheta < 0.14 && Math.abs(l.rho - rho) < 14) || (Math.PI - dTheta < 0.14 && Math.abs(l.rho + rho) < 14);
      });
      if (!duplicate) lines.push({ nx: Math.cos(theta), ny: Math.sin(theta), d: rho, rho, theta });
    }
  } finally {
    found.delete();
  }
  return lines;
}

/**
 * La carte dans un contour : parmi ses droites dominantes, les deux paires de côtés opposés qui forment le
 * quadrilatère plausible le mieux bordé par le contour, puis resserré sur lui.
 */
function quadFromContour(cv: Cv, contour: Mat, width: number, height: number): Candidate | null {
  const count = contour.rows;
  const step = Math.max(1, Math.floor(count / 1600));
  const points = new Float32Array(Math.ceil(count / step) * 2);
  for (let i = 0, k = 0; i < count; i += step) {
    points[k++] = contour.data32S[i * 2]!;
    points[k++] = contour.data32S[i * 2 + 1]!;
  }
  const size = Math.min(width, height);
  const outline = cv.Mat.zeros(height, width, cv.CV_8UC1);
  const single = new cv.MatVector();
  single.push_back(contour);
  let lines: Line[];
  try {
    cv.drawContours(outline, single, 0, new cv.Scalar(255), 1);
    lines = contourLines(cv, outline, Math.round(size * 0.13));
  } finally {
    outline.delete();
    single.delete();
  }
  const tolerance = size * 0.012;
  let best: Candidate | null = null;
  for (let a = 0; a < lines.length; a++) {
    for (let b = a + 1; b < lines.length; b++) {
      if (angleBetween(lines[a]!, lines[b]!) > 0.45) continue; // a et b : côtés opposés, à peu près parallèles
      for (let c = 0; c < lines.length; c++) {
        if (c === a || c === b || angleBetween(lines[a]!, lines[c]!) < 0.95) continue; // c les croise franchement
        for (let d = c + 1; d < lines.length; d++) {
          if (d === a || d === b || angleBetween(lines[c]!, lines[d]!) > 0.45) continue;
          const corners = [intersection(lines[a]!, lines[c]!), intersection(lines[c]!, lines[b]!), intersection(lines[b]!, lines[d]!), intersection(lines[d]!, lines[a]!)];
          if (corners.some((p) => !p)) continue;
          const quad = orderCorners(corners as Point[]);
          if (!plausible(quad, width, height)) continue;
          const coverage = quadCoverage(points, quad, tolerance);
          if (coverage.min < 0.4 || coverage.mean < 0.7) continue;
          const area = polygonArea(quad);
          // À couverture comparable, le plus grand : le tour de la carte plutôt qu'un cadre intérieur.
          if (!best || coverage.mean * Math.sqrt(area) > best.coverage * Math.sqrt(best.area)) best = { quad, area, coverage: coverage.mean };
        }
      }
    }
  }
  if (!best) return null;
  const refined = orderCorners(refineQuad(points, best.quad, size));
  if (!plausible(refined, width, height)) return best;
  return { quad: refined, area: polygonArea(refined), coverage: quadCoverage(points, refined, size * 0.008).mean };
}

/** Quadrilatères candidats d'un masque : un par grande tache. */
function candidatesFromMask(cv: Cv, mask: Mat): Candidate[] {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const candidates: Candidate[] = [];
  try {
    cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    const minArea = mask.cols * mask.rows * 0.07;
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      if (cv.contourArea(contour) >= minArea) {
        const candidate = quadFromContour(cv, contour, mask.cols, mask.rows);
        if (candidate) candidates.push(candidate);
      }
      contour.delete();
    }
  } finally {
    contours.delete();
    hierarchy.delete();
  }
  return candidates;
}

/**
 * Masque de ce qui s'écarte de la couleur du fond, estimée sur le pourtour de la photo. La teinte pèse plus que la
 * clarté : une ombre assombrit le fond sans en changer la couleur, et une carte au bord aussi clair que le fond s'en
 * détache quand même. Le seuil suit le grain du fond (uni, bois, tissu).
 */
function backgroundMask(cv: Cv, small: Mat, kernel: Mat): Mat {
  const rgb = new cv.Mat(), lab = new cv.Mat();
  try {
    cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    cv.GaussianBlur(lab, lab, new cv.Size(7, 7), 0);
    const width = lab.cols, height = lab.rows;
    const data = lab.data as Uint8Array;
    const band = Math.max(4, Math.round(Math.min(width, height) * 0.04));
    const inBand = (x: number, y: number) => x < band || y < band || x >= width - band || y >= height - band;
    // Couleur médiane d'une bande le long des quatre bords.
    const samples: number[][] = [[], [], []];
    for (let y = 0; y < height; y += 3) {
      for (let x = 0; x < width; x += 3) {
        if (!inBand(x, y)) continue;
        const i = (y * width + x) * 3;
        samples[0]!.push(data[i]!); samples[1]!.push(data[i + 1]!); samples[2]!.push(data[i + 2]!);
      }
    }
    const [l0, a0, b0] = samples.map((values) => values.sort((p, q) => p - q)[values.length >> 1] ?? 0) as [number, number, number];
    const gap = new Uint8Array(width * height);
    const edgeGaps: number[] = [];
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        const j = i * 3;
        const d = Math.min(255, 0.5 * Math.abs(data[j]! - l0) + 1.6 * (Math.abs(data[j + 1]! - a0) + Math.abs(data[j + 2]! - b0)));
        gap[i] = d;
        if (x % 3 === 0 && y % 3 === 0 && inBand(x, y)) edgeGaps.push(d);
      }
    }
    edgeGaps.sort((p, q) => p - q);
    const noise = edgeGaps[Math.floor(edgeGaps.length * 0.95)] ?? 0;
    const mask = cv.matFromArray(height, width, cv.CV_8UC1, gap);
    cv.threshold(mask, mask, Math.min(120, Math.max(14, noise * 1.8)), 255, cv.THRESH_BINARY);
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 2);
    cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 2);
    return mask;
  } finally {
    rgb.delete();
    lab.delete();
  }
}

/**
 * Mesure la netteté de l'image le long d'un côté : variation de clarté en travers du côté, moyennée sur sa longueur
 * (coins exclus). Forte sur le bord d'une carte, faible sur le dégradé d'une ombre portée.
 */
function edgeMeter(cv: Cv, channels: Mat[]) {
  const width = channels[0]!.cols, height = channels[0]!.rows;
  // Pour chaque pixel, la variation du canal de couleur où elle est la plus forte : un bord de même clarté que le
  // fond mais d'une autre teinte reste un bord franc.
  const dx = new Float32Array(width * height), dy = new Float32Array(width * height);
  const gx = new cv.Mat(), gy = new cv.Mat();
  try {
    for (const channel of channels) {
      cv.Sobel(channel, gx, cv.CV_32F, 1, 0, 3);
      cv.Sobel(channel, gy, cv.CV_32F, 0, 1, 3);
      const cx = gx.data32F as Float32Array, cy = gy.data32F as Float32Array;
      for (let i = 0; i < dx.length; i++) {
        if (Math.abs(cx[i]!) + Math.abs(cy[i]!) > Math.abs(dx[i]!) + Math.abs(dy[i]!)) { dx[i] = cx[i]!; dy[i] = cy[i]!; }
      }
    }
  } finally {
    gx.delete();
    gy.delete();
  }
  const SAMPLES = 72, CAP = 240;
  return {
    /** Netteté le long du côté a→b, décalé de `da` à un bout et de `db` à l'autre suivant la normale (nx, ny). */
    side(a: Point, b: Point, nx: number, ny: number, da = 0, db = 0): number {
      const ax = a.x + nx * da, ay = a.y + ny * da, bx = b.x + nx * db, by = b.y + ny * db;
      let sum = 0;
      for (let k = 0; k < SAMPLES; k++) {
        const t = 0.12 + (0.76 * k) / (SAMPLES - 1);
        const x = Math.round(ax + (bx - ax) * t), y = Math.round(ay + (by - ay) * t);
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
        const j = y * width + x;
        sum += Math.min(CAP, Math.abs(dx[j]! * nx + dy[j]! * ny));
      }
      return sum / SAMPLES;
    },
  };
}
type EdgeMeter = ReturnType<typeof edgeMeter>;

/** Côtés d'un cadre avec leur normale tournée vers l'extérieur. */
function outwardSides(quad: Quad): { a: Point; b: Point; nx: number; ny: number }[] {
  const center = { x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4, y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4 };
  return quad.map((a, i) => {
    const b = quad[(i + 1) % 4]!;
    let { nx, ny } = lineThrough(a, b);
    if ((a.x + b.x) / 2 * nx + (a.y + b.y) / 2 * ny < center.x * nx + center.y * ny) { nx = -nx; ny = -ny; }
    return { a, b, nx, ny };
  });
}

/** Netteté du côté le moins net d'un cadre : élevée seulement si ses quatre côtés suivent un bord franc. */
function sharpness(meter: EdgeMeter, quad: Quad): number {
  return Math.min(...outwardSides(quad).map(({ a, b, nx, ny }) => Math.max(meter.side(a, b, nx, ny, -1, -1), meter.side(a, b, nx, ny), meter.side(a, b, nx, ny, 1, 1))));
}

/**
 * Rentre chaque côté du cadre jusqu'au bord net de la carte quand il s'est posé sur son ombre. Les masques englobent
 * l'ombre portée, qui décale le cadre vers l'extérieur : là où le côté court le long d'un dégradé mou alors qu'un bord
 * bien plus franc le longe juste à l'intérieur, c'est ce bord qui est retenu. Un côté déjà posé sur un bord franc ne
 * bouge pas : le cadre intérieur de l'illustration, tout aussi net, ne doit jamais être pris pour le tour de la carte.
 */
function snapToEdges(meter: EdgeMeter, quad: Quad, size: number): Quad {
  const inward = Math.round(size * 0.075);
  const reach = Math.max(3, Math.round(size * 0.012));
  const lines = outwardSides(quad).map(({ a, b, nx, ny }) => {
    const score = (da: number, db: number) => meter.side(a, b, nx, ny, da, db);
    const here = Math.max(score(-2, -2), score(-1, -1), score(0, 0), score(1, 1), score(2, 2));
    const needed = Math.max(40, here * 2.2);
    let shift: number | null = null;
    let previous = score(-3, -3);
    for (let d = 4; d <= inward; d++) {
      const v = score(-d, -d);
      if (v >= needed && v >= previous && v >= score(-d - 1, -d - 1)) { shift = -d; break; }
      previous = v;
    }
    if (shift === null) return lineThrough(a, b);
    // Puis l'inclinaison : chaque bout glisse de quelques pixels vers le meilleur alignement.
    let best = { da: shift, db: shift, v: score(shift, shift) };
    for (let da = shift - reach; da <= shift + reach; da++) {
      for (let db = shift - reach; db <= shift + reach; db++) {
        const v = score(da, db);
        if (v > best.v) best = { da, db, v };
      }
    }
    return lineThrough({ x: a.x + nx * best.da, y: a.y + ny * best.da }, { x: b.x + nx * best.db, y: b.y + ny * best.db });
  });
  const corners = lines.map((line, i) => intersection(lines[(i + 3) % 4]!, line));
  return corners.some((c) => !c) ? quad : (corners as Quad);
}

/**
 * Repère la carte dans une image RGBA : plusieurs façons de séparer la carte du fond (bords, seuil clair ou foncé,
 * écart à la couleur du fond) ; dans chaque tache, les quatre côtés sont cherchés comme des droites, si bien que des
 * coins arrondis ou un doigt posé sur un coin ne faussent pas le cadre. Coins en pixels de l'image donnée, ou null.
 */
export function findCardCorners(cv: Cv, rgba: Mat): Quad | null {
  const scale = Math.min(1, DETECT_EDGE / Math.max(rgba.cols, rgba.rows));
  const small = new cv.Mat();
  const gray = new cv.Mat();
  const planes = new cv.MatVector();
  const channels: Mat[] = [];
  const masks: Mat[] = [];
  try {
    cv.resize(rgba, small, new cv.Size(Math.round(rgba.cols * scale), Math.round(rgba.rows * scale)), 0, 0, cv.INTER_AREA);
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.split(small, planes);
    for (let c = 0; c < 3; c++) {
      const channel = planes.get(c);
      channels.push(channel);
      cv.GaussianBlur(channel, channel, new cv.Size(5, 5), 0);
    }
    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
    try {
      // Bords francs, cherchés dans chaque canal de couleur puis réunis.
      const edges = cv.Mat.zeros(small.rows, small.cols, cv.CV_8UC1);
      masks.push(edges);
      const found = new cv.Mat();
      try {
        for (const channel of channels) {
          cv.Canny(channel, found, 30, 90);
          cv.bitwise_or(edges, found, edges);
        }
      } finally {
        found.delete();
      }
      cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 2);
      for (const type of [cv.THRESH_BINARY, cv.THRESH_BINARY_INV]) {
        const mask = new cv.Mat();
        masks.push(mask);
        cv.threshold(gray, mask, 0, 255, type + cv.THRESH_OTSU);
        cv.morphologyEx(mask, mask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 2);
      }
      masks.push(backgroundMask(cv, small, kernel));
    } finally {
      kernel.delete();
    }

    const candidates = masks.flatMap((mask) => candidatesFromMask(cv, mask));
    if (candidates.length === 0) return null;
    const meter = edgeMeter(cv, channels);
    // La plus grande tache plausible est la carte : entre un cadre qui déborde sur l'ombre et un autre qui s'arrête au
    // cadre intérieur de l'illustration, le plus grand ne rogne jamais la carte. Entre cadres de même taille, celui
    // dont les quatre côtés suivent un bord franc l'emporte.
    const largest = Math.max(...candidates.map((c) => c.area));
    const size = Math.min(small.cols, small.rows);
    const best = candidates
      .filter((c) => c.area >= largest * 0.97)
      .map((c) => ({ ...c, sharpness: sharpness(meter, c.quad) }))
      .sort((p, q) => q.sharpness - p.sharpness || q.coverage - p.coverage)[0]!;
    const snapped = orderCorners(snapToEdges(meter, best.quad, size));
    const quad = plausible(snapped, small.cols, small.rows) ? snapped : best.quad;
    return quad.map((p) => ({ x: p.x / scale, y: p.y / scale })) as Quad;
  } finally {
    small.delete();
    gray.delete();
    planes.delete();
    for (const m of channels) m.delete();
    for (const m of masks) m.delete();
  }
}

/** Marge de fond gardée autour de la carte, rapportée à sa largeur : 5 %, soit 3 mm. */
export const CARD_MARGIN = 0.05;

/**
 * Homographie (3 × 3, par lignes) qui envoie quatre points sur quatre autres : la transformation d'un plan vu en
 * perspective. Null si les points sont alignés.
 */
export function homography(from: Quad, to: Quad): number[] | null {
  // Huit équations linéaires à huit inconnues, résolues par élimination de Gauss avec pivot partiel.
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]!, { x: u, y: v } = to[i]!;
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    m.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let row = col + 1; row < 8; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    if (Math.abs(m[pivot]![col]!) < 1e-10) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let row = 0; row < 8; row++) {
      if (row === col) continue;
      const factor = m[row]![col]! / m[col]![col]!;
      for (let k = col; k < 9; k++) m[row]![k]! -= factor * m[col]![k]!;
    }
  }
  return [...m.map((row, i) => row[8]! / row[i]!), 1];
}

/** Image de sortie d'un recadrage : sa taille, et l'homographie qui ramène chacun de ses pixels dans la photo. */
export interface WarpPlan { width: number; height: number; toSource: number[] }

/**
 * Prépare le redressement de la carte délimitée par ses quatre coins : image en portrait, la carte à plat au format
 * carte, entourée d'une marge de fond pour que ses bords et ses quatre angles se voient en entier. Une carte
 * photographiée couchée est tournée d'un quart de tour. Si la carte est trop près du bord de la photo, la marge est
 * réduite d'autant : rien n'est inventé au-delà de la photo.
 */
export function planWarp(corners: Quad, imageWidth: number, imageHeight: number, marginRatio = CARD_MARGIN): WarpPlan | null {
  let [tl, tr, br, bl] = corners;
  const width = Math.max(distance(tl, tr), distance(bl, br));
  const height = Math.max(distance(tl, bl), distance(tr, br));
  if (width > height) [tl, tr, br, bl] = [bl, tl, tr, br];
  const cardHeight = Math.round(Math.min(OUTPUT_HEIGHT, Math.max(distance(tl, bl), distance(tr, br))));
  const cardWidth = Math.round(cardHeight * CARD_RATIO);
  if (cardWidth < 8) return null;
  const plan = (margin: number): WarpPlan | null => {
    const toSource = homography(
      [{ x: margin, y: margin }, { x: margin + cardWidth, y: margin }, { x: margin + cardWidth, y: margin + cardHeight }, { x: margin, y: margin + cardHeight }],
      [tl, tr, br, bl],
    );
    return toSource && { width: cardWidth + 2 * margin, height: cardHeight + 2 * margin, toSource };
  };
  /** La photo couvre-t-elle toute l'image de sortie ? */
  const fits = (candidate: WarpPlan | null) => {
    if (!candidate) return false;
    const h = candidate.toSource;
    return [[0, 0], [candidate.width, 0], [candidate.width, candidate.height], [0, candidate.height]].every(([x, y]) => {
      const k = h[6]! * x! + h[7]! * y! + h[8]!;
      const sx = (h[0]! * x! + h[1]! * y! + h[2]!) / k, sy = (h[3]! * x! + h[4]! * y! + h[5]!) / k;
      return k > 0 && sx >= 0 && sy >= 0 && sx <= imageWidth - 1 && sy <= imageHeight - 1;
    });
  };
  const full = Math.round(cardWidth * marginRatio);
  if (full <= 0 || fits(plan(full))) return plan(Math.max(0, full));
  let low = 0, high = full;
  for (let i = 0; i < 6; i++) {
    const mid = (low + high) / 2;
    if (fits(plan(mid))) low = mid;
    else high = mid;
  }
  return plan(Math.floor(low));
}

/** Redresse la carte avec OpenCV (interpolation bicubique) : voir `planWarp`. */
export function warpCard(cv: Cv, rgba: Mat, corners: Quad, marginRatio = CARD_MARGIN): Mat {
  const plan = planWarp(corners, rgba.cols, rgba.rows, marginRatio);
  if (!plan) throw new Error("cadre de recadrage dégénéré");
  const transform = cv.matFromArray(3, 3, cv.CV_64FC1, plan.toSource);
  const out = new cv.Mat();
  try {
    cv.warpPerspective(rgba, out, transform, new cv.Size(plan.width, plan.height), cv.INTER_CUBIC + cv.WARP_INVERSE_MAP, cv.BORDER_REPLICATE);
  } finally {
    transform.delete();
  }
  return out;
}

/**
 * Le même redressement sans OpenCV (interpolation bilinéaire) : le cadrage à la main reste possible quand OpenCV n'a
 * pas pu se charger.
 */
export function warpPixels(source: ImageData, plan: WarpPlan): ImageData {
  const out = new ImageData(plan.width, plan.height);
  const src = source.data, dst = out.data;
  const sw = source.width, sh = source.height;
  const h = plan.toSource;
  for (let y = 0, o = 0; y < plan.height; y++) {
    for (let x = 0; x < plan.width; x++, o += 4) {
      const k = h[6]! * x + h[7]! * y + h[8]!;
      const sx = Math.min(sw - 1, Math.max(0, (h[0]! * x + h[1]! * y + h[2]!) / k));
      const sy = Math.min(sh - 1, Math.max(0, (h[3]! * x + h[4]! * y + h[5]!) / k));
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const fx = sx - x0, fy = sy - y0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        dst[o + ch] = (src[a + ch]! * (1 - fx) + src[b + ch]! * fx) * (1 - fy) + (src[c + ch]! * (1 - fx) + src[d + ch]! * fx) * fy;
      }
      dst[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Issue du recadrage : `cropped`, ou la raison pour laquelle la photo d'origine est gardée (image illisible ou trop
 * petite, OpenCV trop long à charger ou en échec, carte non repérée, erreur pendant le traitement).
 */
export type CropOutcome = "cropped" | "unreadable" | "too-small" | "opencv-timeout" | "opencv-failed" | "not-found" | "failed";

/** Attente maximale d'OpenCV pour une photo : au-delà, la photo part non recadrée plutôt que de faire attendre. */
const OPENCV_WAIT_MS = 20_000;
/** Les photos de téléphone dépassent souvent 4000 px : 2400 suffisent largement pour une carte nette. */
const WORK_EDGE = 2400;

/** Photo décodée, orientation EXIF appliquée, ramenée à la taille de travail. Null si le fichier n'est pas une image. */
async function decodePhoto(file: Blob): Promise<HTMLCanvasElement | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  const scale = Math.min(1, WORK_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d", { willReadFrequently: true })!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

const toJpeg = (canvas: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));

export interface ScannedPhoto {
  /** La carte recadrée, ou le fichier d'origine si le recadrage n'a pas eu lieu. */
  blob: Blob;
  cropped: boolean;
  outcome: CropOutcome;
  /**
   * Coins de la carte repérés sur la photo, en fractions de sa largeur et de sa hauteur (orientation appliquée) :
   * point de départ du cadrage à la main. Null si la carte n'a pas été repérée.
   */
  corners: Quad | null;
}

/**
 * Photo prise au téléphone → carte redressée et recadrée (JPEG). `cropped` dit si le recadrage a eu lieu ; sinon
 * le fichier d'origine est rendu tel quel, et `outcome` dit pourquoi.
 */
export async function scanCardPhoto(file: Blob): Promise<ScannedPhoto> {
  const original = (outcome: Exclude<CropOutcome, "cropped">): ScannedPhoto => ({ blob: file, cropped: false, outcome, corners: null });
  const canvas = await decodePhoto(file);
  if (!canvas) return original("unreadable");
  if (Math.min(canvas.width, canvas.height) < MIN_EDGE) return original("too-small");
  let cv: Cv;
  const waitStart = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    ({ cv } = await Promise.race([
      loadOpenCv(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), OPENCV_WAIT_MS);
      }),
    ]));
  } catch (e) {
    const waited = Math.round(performance.now() - waitStart);
    const timedOut = e instanceof Error && e.message === "timeout";
    console.warn(`dexlane: recadrage indisponible (OpenCV ${timedOut ? "trop long à charger" : "en échec"} après ${waited} ms)`, e);
    return original(timedOut ? "opencv-timeout" : "opencv-failed");
  } finally {
    clearTimeout(timer);
  }

  const src = cv.imread(canvas);
  try {
    const corners = findCardCorners(cv, src);
    if (!corners) {
      console.info("dexlane: carte non repérée sur la photo, photo d'origine gardée");
      return original("not-found");
    }
    const card = warpCard(cv, src, corners);
    const out = document.createElement("canvas");
    cv.imshow(out, card);
    card.delete();
    const blob = await toJpeg(out);
    const relative = corners.map((p) => ({ x: p.x / canvas.width, y: p.y / canvas.height })) as Quad;
    return blob ? { blob, cropped: true, outcome: "cropped", corners: relative } : original("failed");
  } catch (e) {
    console.warn("dexlane: recadrage en échec", e);
    return original("failed");
  } finally {
    src.delete();
  }
}

/** Cadre proposé quand la carte n'a pas été repérée : un rectangle au format carte, centré sur la photo. */
export function defaultCorners(imageWidth: number, imageHeight: number): Quad {
  const height = Math.min(imageHeight * 0.78, (imageWidth * 0.78) / CARD_RATIO);
  const w = (height * CARD_RATIO) / imageWidth / 2, h = height / imageHeight / 2;
  return [{ x: 0.5 - w, y: 0.5 - h }, { x: 0.5 + w, y: 0.5 - h }, { x: 0.5 + w, y: 0.5 + h }, { x: 0.5 - w, y: 0.5 + h }];
}

/**
 * Cadrage à la main : redresse et recadre la photo d'après quatre coins posés par l'utilisateur (fractions de la
 * largeur et de la hauteur de la photo). OpenCV sert s'il est déjà chargé ; sinon le redressement se fait sans lui.
 */
export async function cropCardPhoto(file: Blob, corners: Quad): Promise<Blob> {
  const canvas = await decodePhoto(file);
  if (!canvas) throw new Error("photo illisible");
  const quad = orderCorners(corners.map((p) => ({ x: p.x * canvas.width, y: p.y * canvas.height })));
  const out = document.createElement("canvas");
  const cv = (await loading?.catch(() => null))?.cv;
  if (cv) {
    const src = cv.imread(canvas);
    try {
      const card = warpCard(cv, src, quad);
      cv.imshow(out, card);
      card.delete();
    } finally {
      src.delete();
    }
  } else {
    const plan = planWarp(quad, canvas.width, canvas.height);
    if (!plan) throw new Error("cadre de recadrage dégénéré");
    const pixels = warpPixels(canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height), plan);
    out.width = plan.width;
    out.height = plan.height;
    out.getContext("2d")!.putImageData(pixels, 0, 0);
  }
  const blob = await toJpeg(out);
  if (!blob) throw new Error("recadrage impossible");
  return blob;
}
