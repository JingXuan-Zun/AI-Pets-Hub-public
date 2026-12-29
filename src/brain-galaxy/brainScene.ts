import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { seededRandom, type BrainData } from './brainData';
import { guessPermanent, KEPT_DAYS, looksUseless, MAX_REMINDERS, PENDING_DAYS, predictGroup, REMIND_AFTER_DAYS, type PermanentGuess } from './brainKeeping';
import { bestVersion, experienceProblem, LEARNED_SAMPLES, looksLikeCorrection, type Experience } from './brainExperience';
import { BRAIN_RADIUS, brainSpotFor, galaxySpotFor, layoutBrain, pointOnShell, type BrainLayout, type PlacedCluster, type PlacedGalaxy, type PlacedMemory, type PlacedSub } from './brainLayout';

// The memory brain in 3D (2026-11-22). Looks after Jarvis's brain in Age of Ultron: no drawn
// sphere — glowing fragments (points, small cards, circuit traces, broken orbit rings) gather into
// one, around a bright core. Fly in: whole brain → galaxy (category) → star cluster (topic) →
// star (memory). Alive: it breathes when idle; thinking sends waves through it and light dots
// along the paths from the memories used out through the shell.

export type BrainTheme = 'amber' | 'pink' | 'cyan';
const THEME_HUE: Record<BrainTheme, number> = { amber: 0.075, cyan: 0.53, pink: 0.93 };

export interface BrainLevel { kind: 'brain' | 'core' | 'galaxy' | 'cluster' | 'sub'; id: string; name: string }

const POINT_VERTEX = /* glsl */ `
attribute float size; attribute vec3 color; attribute float birth; attribute float phase; attribute float shape; attribute float activation; attribute float noted; attribute float away;
uniform float time; uniform float growth; uniform float waveRadius; uniform float waveStrength; uniform float pixelRatio;
uniform vec3 focusCenter; uniform float focusRadius; uniform float focusFade; uniform float cardShapes; uniform float levelGain; uniform float maxPointSize;
uniform float selfGain; uniform float twinkle; uniform float sizeScale;
uniform vec3 hollowOrigin; uniform vec3 hollowDir; uniform float hollowRadius; uniform float hollowSoft; uniform float hollowAmount;
// The opening (11-23, user): seen from the whole brain, a round window straight through the middle
// shows only the core and the lines to it. How much a point at p is hidden (0 = shown).
float hollowHide(vec3 p) {
  vec3 rel = p - hollowOrigin;
  float perp = length(rel - hollowDir * dot(rel, hollowDir));
  return hollowAmount * (1.0 - smoothstep(hollowRadius - hollowSoft, hollowRadius, perp)) * smoothstep(7.0, 13.0, length(p));
}

varying vec3 vColor; varying float vAlpha; varying float vShape;
void main() {
  vec3 moved = position;
  vec4 mv = modelViewMatrix * vec4(moved, 1.0);
  float visible = step(birth, growth);
  float breathe = 0.78 + 0.22 * sin(time * 0.9 + phase * 6.2831);
  float d = length(position);
  float wave = waveStrength * exp(-pow(d - waveRadius, 2.0) / 30.0);
  float fd = distance(position, focusCenter);
  // Outside the part you are in: by distance, and (11-25) memories of other groups scattered through it.
  float focus = mix(1.0, 0.1, focusFade * max(smoothstep(focusRadius, focusRadius * 1.7, fd), away));
  vec3 base = color;
  // Star twinkle (11-23, user): what you can click flickers like a star — short bright flashes at
  // its own pace, only for points in the part you are looking at.
  float spark = pow(max(0.0, sin(time * (0.55 + phase * 1.6) + phase * 53.0)), 14.0);
  float tw = twinkle * (1.0 - focusFade * smoothstep(focusRadius, focusRadius * 1.2, fd));
  vColor = base * (breathe + wave * 2.2 + activation * 3.0) * focus * (1.0 - noted * 0.75) * (activation > 0.3 ? 1.0 : levelGain) * selfGain * (1.0 + tw * (spark * 2.6 - 0.2));
  float hidden = hollowHide(moved);
  vAlpha = visible * focus * (1.0 - hidden);
  vShape = shape > 1.5 ? 2.0 : shape * cardShapes;
  // Points right in front of the camera are capped, so flying in does not fill the view with glare.
  gl_PointSize = (1.0 - hidden * 0.7) * min(size * sizeScale * (1.0 - noted * 0.8) * pixelRatio * (1.0 + wave * 0.7 + activation * 1.4) * (320.0 / max(-mv.z, 0.5)), maxPointSize * pixelRatio * (1.0 + activation)) * (1.0 + tw * spark * 0.7);
  gl_Position = projectionMatrix * mv;
}`;

const BEACON_VERTEX = /* glsl */ `
attribute float size; attribute vec3 color; attribute float phase; attribute float on; attribute float hover;
uniform float time; uniform float pixelRatio;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float spark = pow(0.5 + 0.5 * sin(time * (0.7 + phase * 1.4) + phase * 40.0), 3.0);
  vAlpha = on * (0.45 + 0.55 * spark) * (1.0 + hover * 0.9);
  vColor = color;
  gl_PointSize = size * pixelRatio * (0.8 + 0.35 * spark) * (1.0 + hover * 0.45);
  gl_Position = projectionMatrix * mv;
}`;

const BEACON_FRAGMENT = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float r = length(p);
  float core = smoothstep(0.11, 0.0, r);
  float halo = smoothstep(0.5, 0.0, r) * 0.22;
  float rays = (smoothstep(0.03, 0.0, abs(p.x)) + smoothstep(0.03, 0.0, abs(p.y))) * smoothstep(0.5, 0.04, r) * 0.65;
  float a = (core * 1.5 + halo + rays) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * a, a);
}`;

/** Experience orbs (11-24, user): solid and lit, no ring. */
const ORB_FRAGMENT = /* glsl */ `
uniform vec3 tint; uniform float gain;
varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  vec3 l = normalize(vec3(-0.45, 0.6, 0.65));
  float diffuse = 0.28 + 0.72 * max(dot(n, l), 0.0);
  float highlight = pow(max(dot(reflect(-l, n), v), 0.0), 24.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);
  vec3 color = tint * diffuse * 0.75 + vec3(1.0) * highlight * 0.45 + tint * rim * 0.5;
  gl_FragColor = vec4(color * gain, 1.0);
}`;

const GOLD_VERTEX = /* glsl */ `
varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

/**
 * A ball of gold with her prompt engraved in it (11-24, user): lit metal — soft light from upper
 * left, a highlight, a warm rim — and the letters cut into it: darker grooves with a faint glow
 * deep inside, a bright lip along their upper edge.
 */
const GOLD_FRAGMENT = /* glsl */ `
uniform sampler2D engraving; uniform float gain; uniform float glow;
varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  vec3 l = normalize(vec3(-0.45, 0.6, 0.65));
  float diffuse = 0.32 + 0.68 * max(dot(n, l), 0.0);
  float highlight = pow(max(dot(reflect(-l, n), v), 0.0), 28.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.2);
  vec4 cut = texture2D(engraving, vUv);
  float groove = cut.r;      // inside a letter
  float lip = cut.g;         // the lit upper edge of a letter
  vec3 gold = vec3(1.0, 0.64, 0.2);
  vec3 metal = gold * diffuse * 0.62 + vec3(1.0, 0.88, 0.6) * highlight * 0.55 + gold * rim * 0.45;
  vec3 color = mix(metal, gold * 0.04 + gold * glow * 0.3, groove) + vec3(1.0, 0.85, 0.55) * lip * diffuse * 0.55;
  gl_FragColor = vec4(color * gain, 1.0);
}`;

/** The words at the heart of the trial brain (made up; the real one is her own prompt, drawn without anyone reading it out). */
const CORE_PROMPT = '我是她。我住在你的电脑里，陪你聊天，帮你做事。我记得你说过的话，也会慢慢长大。做事之前先想一想，做完之后看一眼。不确定就问你，不乱猜。你说别吵我就安静。我们是一家人。';

const POINT_FRAGMENT = /* glsl */ `
varying vec3 vColor; varying float vAlpha; varying float vShape;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float a;
  if (vShape > 1.5) {
    // A permanent memory: a bright dot inside a steady ring.
    float r = length(p);
    float dot = smoothstep(0.2, 0.0, r);
    a = dot * dot * 1.4 + smoothstep(0.05, 0.0, abs(r - 0.38)) * 0.95;
  } else if (vShape > 0.5) {
    vec2 q = abs(p);
    float box = step(q.x, 0.44) * step(q.y, 0.3);
    float inner = step(q.x, 0.36) * step(q.y, 0.22);
    float bar = step(abs(p.y + 0.05), 0.025) * step(q.x, 0.3);
    a = box * (1.0 - inner) * 0.95 + box * 0.18 + bar * 0.6;
  } else {
    float r = length(p);
    a = smoothstep(0.5, 0.0, r);
    a = a * a * 1.2;
  }
  a *= vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * a, a);
}`;

const LINE_VERTEX = /* glsl */ `
attribute vec3 color; attribute float alpha; attribute float birth;
uniform float time; uniform float growth; uniform float waveRadius; uniform float waveStrength;
uniform vec3 focusCenter; uniform float focusRadius; uniform float focusFade;
uniform vec3 camPos; uniform float nearFade; uniform float farFade; uniform float flow; uniform float levelGain; uniform float hollowSelf;
uniform vec3 hollowOrigin; uniform vec3 hollowDir; uniform float hollowRadius; uniform float hollowSoft; uniform float hollowAmount;
// The opening (11-23, user): seen from the whole brain, a round window straight through the middle
// shows only the core and the lines to it. How much a point at p is hidden (0 = shown).
float hollowHide(vec3 p) {
  vec3 rel = p - hollowOrigin;
  float perp = length(rel - hollowDir * dot(rel, hollowDir));
  return hollowAmount * (1.0 - smoothstep(hollowRadius - hollowSoft, hollowRadius, perp)) * smoothstep(7.0, 13.0, length(p));
}

varying vec3 vColor; varying float vA;
void main() {
  float d = length(position);
  vec3 moved = position;
  float wave = waveStrength * exp(-pow(d - waveRadius, 2.0) / 30.0);
  float cam = farFade > 0.0 ? 1.0 - smoothstep(nearFade, farFade, distance(position, camPos)) : 1.0;
  float fd = distance(position, focusCenter);
  float focus = mix(1.0, 0.08, focusFade * smoothstep(focusRadius, focusRadius * 1.7, fd));
  float pulse = flow > 0.0 ? 0.65 + 0.35 * sin(d * 0.35 - time * 2.2) : 1.0;
  vA = alpha * step(birth, growth) * cam * focus * pulse * (0.85 + wave * 2.5) * levelGain * (1.0 - hollowSelf * hollowHide(moved));
  vColor = color;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(moved, 1.0);
}`;

const LINE_FRAGMENT = /* glsl */ `
varying vec3 vColor; varying float vA;
void main() { if (vA < 0.004) discard; gl_FragColor = vec4(vColor * vA, vA); }`;

const SIGNAL_VERTEX = /* glsl */ `
attribute float size; attribute vec3 color; uniform float pixelRatio; varying vec3 vColor;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vColor = color;
  gl_PointSize = size * pixelRatio * (320.0 / max(-mv.z, 0.5)); gl_Position = projectionMatrix * mv; }`;
const SIGNAL_FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() { float r = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, r); a = a * a * 1.6; if (a < 0.01) discard; gl_FragColor = vec4(vColor * a, a); }`;

/** Strip connections: at most this many at once, line smoothness, dots per line. */
const STRIP_LINK_SLOTS = 8;
/** Neuron sizes (11-25, user): just remembered 5.0, shrinking over SHRINK_DAYS to 1.5, then fixed; permanent 1.0. */
const NEW_SIZE = 5;
/**
 * Pixels per size unit at each level's own viewing distance: so 1.0 / 1.5 / 5.0 are 1.6 / 2.4 /
 * 8 px on the whole brain (160,000 of them) and 3 / 4.5 / 15 px inside a small ball.
 */
const SIZE_PIXELS: Record<BrainLevel['kind'], number> = { brain: 1.1, core: 1.6, galaxy: 2, cluster: 2.6, sub: 3 };
/** Neuron brightness on the whole brain / core view: dimmer only when there are very many (160,000 would glow into one blob). */
function crowdGain(count: number) {
  return Math.min(1, Math.max(0.5, Math.sqrt(20000 / Math.max(1, count))));
}
const SETTLED_SIZE = 1.5;
const SHRINK_DAYS = 15;
const PERMANENT_SIZE = 1;
/** Room for twinkling stars on clickable groups (categories + topics, with room for new ones). */
const BEACON_SLOTS = 160;
/** How far from the core the core's view stands: the core (radius about 4) fills the middle of the view. */
const CORE_VIEW_DISTANCE = 15;
interface Crystal {
  experience: Experience;
  position: THREE.Vector3;
  /** Its orbit: a ring round the core (one ring per area), where on it, and how fast. */
  orbit: { u: THREE.Vector3; v: THREE.Vector3; radius: number; angle: number; speed: number };
  mesh: THREE.Group;
  faces: THREE.ShaderMaterial;
  label: CSS2DObject;
  /** Lit while she uses it, fading back. */
  flare: number;
  hover: number;
  spin: number;
}
interface LevelLook { bloom: number; gain: number; hollow: number; maxPoint: number; nebula: number; twinkle: number }
/**
 * How each level looks. Inside, the galaxy clouds dim right down (11-23, user: empty parts were as
 * bright as the groups, so you could not tell what to click) and memories twinkle like stars.
 */
const LEVEL_LOOK: Record<BrainLevel['kind'], LevelLook> = {
  brain: { bloom: 0.95, gain: 1, hollow: 1, maxPoint: 64, nebula: 0.3, twinkle: 0.25 },
  cluster: { bloom: 0.42, gain: 0.45, hollow: 0, maxPoint: 44, nebula: 0.12, twinkle: 1 },
  core: { bloom: 0.7, gain: 0.8, hollow: 0, maxPoint: 40, nebula: 0.3, twinkle: 0.35 },
  galaxy: { bloom: 0.62, gain: 0.62, hollow: 0, maxPoint: 40, nebula: 0.22, twinkle: 0.55 },
  sub: { bloom: 0.42, gain: 0.45, hollow: 0, maxPoint: 44, nebula: 0.12, twinkle: 1 },
};
/** Scan lines: at most this many at once, smoothness, a new pair every SCAN_EVERY s, each lives SCAN_LIFE s. */
const SCAN_SLOTS = 48;
const SCAN_STEPS = 14;
const SCAN_EVERY = 0.09;
const SCAN_LIFE = 1.6;
const STRIP_LINK_STEPS = 40;
const STRIP_DOTS = 6;

const SLAB_VERTEX = /* glsl */ `
attribute float size; attribute vec3 color; attribute float shape;
uniform float pixelRatio; uniform vec3 tint; uniform float opacity;
varying vec3 vColor; varying float vShape;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vColor = color * tint * opacity;
  vShape = shape;
  gl_PointSize = min(size * pixelRatio * (320.0 / max(-mv.z, 0.5)), 40.0 * pixelRatio);
  gl_Position = projectionMatrix * mv;
}`;
const SLAB_FRAGMENT = /* glsl */ `
varying vec3 vColor; varying float vShape;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float a;
  if (vShape > 0.5) {
    vec2 q = abs(p);
    float box = step(q.x, 0.44) * step(q.y, 0.3);
    float inner = step(q.x, 0.34) * step(q.y, 0.2);
    a = box * (1.0 - inner) * 0.9 + box * 0.22;
  } else {
    float r = length(p);
    a = smoothstep(0.5, 0.0, r);
    a = a * a * 1.3;
  }
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * a, a);
}`;

interface Signal { curve: THREE.CatmullRomCurve3; start: number; duration: number; size: number; onArrive?: () => void; arrived?: boolean }
interface Tween { from: THREE.Vector3; to: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number; duration: number }

const SIGNAL_SLOTS = 48;
/** Ambient life (11-22): small lights always hopping between linked memories, and a few memories surfacing as faint text. */
const RUNNERS = 120;
/** One dot each (11-23: decoration must not look like a thought's dot trains). */
const RUNNER_TRAIL = 1;
const GHOST_SLOTS = 3;
const SPARE_SLOTS = 240;

/**
 * The renderer, its effect chain and the compiled shaders, kept between brains (12-02, user:
 * opening and closing the memory page froze it). In this app creating a WebGL renderer costs
 * about half a second, its first resize as much again, and every shader was compiled anew — the
 * page froze 2.4–3.4 s each time the workspace opened or closed. Now the next brain borrows the
 * same set and only resizes it when its size really differs. One set is kept; a second brain
 * shown at the same time gets its own, which is freed with it.
 */
interface RenderKit { renderer: THREE.WebGLRenderer; composer: EffectComposer; renderPass: RenderPass; bloom: UnrealBloomPass; size: string; inUse: boolean }
let keptKit: RenderKit | null = null;
/** The core's engraving (her persona prompt as gold letters), for the words it was made from. */
let engravingCache: { canvas: HTMLCanvasElement; text: string } | null = null;

function takeRenderKit(): RenderKit {
  if (keptKit && !keptKit.inUse && !keptKit.renderer.getContext().isContextLost()) {
    keptKit.inUse = true;
    return keptKit;
  }
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  // Checking every shader for errors makes the page wait for each one to compile.
  renderer.debug.checkShaderErrors = false;
  const renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  const composer = new EffectComposer(renderer);
  composer.addPass(renderPass);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.95, 0.55, 0.12);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const kit: RenderKit = { bloom, composer, inUse: true, renderPass, renderer, size: '' };
  if (!keptKit || keptKit.renderer.getContext().isContextLost()) keptKit = kit;
  return kit;
}

function giveBackRenderKit(kit: RenderKit) {
  kit.renderer.domElement.remove();
  kit.renderer.domElement.style.cursor = '';
  if (kit === keptKit) { kit.inUse = false; return; }
  kit.composer.dispose();
  kit.renderer.dispose();
  kit.renderer.forceContextLoss();
}
/** Region names shown at a time (the ones furthest right on screen). */
const LABELS_PER_ROUND = 3;
const DYNAMIC_LINK_SLOTS = 3000;
/**
 * Decorative lights on the surface (11-23, user: like the sun's surface): each runs in an arc over
 * the shell, then dives into its own region to a memory. Its route only shows while it runs.
 */
const SURFACE_RUNNERS = 26;
const SURFACE_SAMPLES = 72;
/** Note cards shown at once at the innermost level, and how far apart they must be on screen. */
const NOTE_SLOTS = 26;
const NOTE_GAP = { x: 128, y: 24 };
const TRAIL = 14;

export interface BrainSceneOptions {
  /**
   * Real memories (11-25): nothing made up happens — no imagined memories, no guard taking
   * memories out on its own, no guessing which are permanent (the graph says so).
   */
  live?: boolean;
  /** Words engraved on the gold core: her persona prompt (drawn by the program, read by no one). */
  coreText?: string;
  /** The core was clicked (the page opens her persona). */
  onSelectCore?: () => void;
  onLevelChange?: (path: BrainLevel[]) => void;
  onSelect?: (memory: PlacedMemory | null) => void;
  /** An experience crystal was clicked (null: closed). */
  onSelectExperience?: (experience: Experience | null) => void;
  /** After the person stops turning or zooming the view (for the trial log). */
  onViewSettled?: () => void;
  /** Something changed on the memory strip or in the deletion group (trial page lists them). */
  onKeepingChange?: () => void;
  /** Something about the shared experiences she should tell you (a new one went in, a better way took over…). */
  onExperienceNews?: (text: string) => void;
  /** A strip was clicked (null: closed): show what is on it. */
  onOpenStrip?: (kind: 'memory' | 'delete' | null) => void;
}

export class BrainScene {
  readonly layout: BrainLayout;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly kit: RenderKit;
  private readonly labelRenderer: CSS2DRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  /** Free rotation in every direction (11-23, user: a full 360° roll); labels stay upright as they are screen-facing. */
  private readonly controls: TrackballControls;
  /** Slow turn on its own while looking at the whole brain. */
  private autoRotate = true;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly root = new THREE.Group();
  private readonly coreGroup = new THREE.Group();
  private readonly orbitGroup = new THREE.Group();
  private readonly clock = new THREE.Clock();
  private readonly uniforms = {
    camPos: { value: new THREE.Vector3() },
    cardShapes: { value: 1 },
    hollowAmount: { value: 1 },
    hollowDir: { value: new THREE.Vector3(0, 0, 1) },
    hollowOrigin: { value: new THREE.Vector3() },
    hollowRadius: { value: BRAIN_RADIUS * 0.8 },
    hollowSoft: { value: BRAIN_RADIUS * 0.16 },
    levelGain: { value: 1 },
    selfGain: { value: 1 },
    sizeScale: { value: 1 },
    twinkle: { value: 0 },
    maxPointSize: { value: 64 },
    farFade: { value: 0 },
    flow: { value: 0 },
    focusCenter: { value: new THREE.Vector3() },
    focusFade: { value: 0 },
    focusRadius: { value: 1000 },
    growth: { value: 1 },
    nearFade: { value: 0 },
    pixelRatio: { value: 1 },
    time: { value: 0 },
    waveRadius: { value: 0 },
    waveStrength: { value: 0 },
  };
  private readonly pointMaterial: THREE.ShaderMaterial;
  private memoryGeometry!: THREE.BufferGeometry;
  private readonly activation: Float32Array;
  /** Lasting glow of warm memories (setWarmth); activation never fades below it. */
  private readonly warmth: Float32Array;
  private readonly memoryBirth: Float32Array;
  private readonly colorables: Array<{ geometry: THREE.BufferGeometry; hues: Float32Array; lightness: Float32Array; saturation: Float32Array }> = [];
  private readonly signals: Signal[] = [];
  private signalGeometry!: THREE.BufferGeometry;
  private readonly waves: Array<{ start: number; duration: number; strength: number }> = [];
  private readonly galaxyLabels = new Map<string, CSS2DObject>();
  private readonly clusterLabels = new Map<string, CSS2DObject>();
  private readonly subLabels = new Map<string, CSS2DObject>();
  private readonly memoryLabel: CSS2DObject;
  private tween: Tween | null = null;
  private focusTarget = { center: new THREE.Vector3(), fade: 0, radius: 1000 };
  /** Deeper levels are dimmer, with less glow and smaller points (11-22: inside was too bright). */
  private levelLook: LevelLook = LEVEL_LOOK.brain;
  /** Per-level brightness of the galaxy clouds (dim inside, so only real groups stand out) and memory twinkle. */
  private readonly nebulaGain = { value: 1 };
  private readonly memoryTwinkle = { value: 0.25 };
  /**
   * Neuron sizes are scaled per level (11-25, user): seen whole, the brain is far away and every
   * neuron was under 2 px (no difference to see); inside a small ball all were cut to the same
   * 20 px. Each level now sets how many pixels one size unit is at its own viewing distance, so
   * 1.0 : 1.5 : 5.0 reads the same everywhere.
   */
  readonly memSizeScale = { value: 1 };
  private memSizeTarget = 1;
  private readonly memGain = { value: 1 };
  /** The neurons' own size limit: grows with the size slider, so big and small stay apart. */
  private readonly memCap = { value: 64 };
  /** 1 normally; fades once you arrive at the core's view so it does not block the view (11-23). */
  private readonly coreFade = { value: 1 };
  /** The experience region: crystals round the core (11-23). */
  private readonly crystals: Crystal[] = [];
  private readonly crystalGroup = new THREE.Group();
  private selectedExperience: string | null = null;
  /** How much wider the experience rings are drawn now (wide on the whole brain, 1 at the core). */
  private experienceSpread = 1;
  /** All shared experiences (the list the orbs are made from). */
  experienceList: Experience[] = [];
  /**
   * Experiences waiting on the memory strip (11-24): two days like memories, editable. `targetId`:
   * a new way of doing an experience that already exists (it joins as another version).
   */
  readonly pendingExperiences: Array<{ id: string; draft: Experience; targetId: string | null; created: number; along: number; across: number }> = [];
  /** Experiences the guard took out (failing, or long unused), waiting for your word. */
  readonly heldExperiences: Array<{ id: string; reason: string; along: number; across: number; reportDay: number; reminders: number }> = [];
  private readonly keptExperienceUntil = new Map<string, number>();
  private nextExperienceCheck = 8;
  private pendingExperienceCount = 0;
  /** The last time she used an experience: which, which way, and whether it worked. */
  lastExperienceUse: { id: string; version: number; success: boolean } | null = null;
  private readonly coreRingGain = { value: 1 };
  /** Brightness of the prompt ball at the centre. */
  private readonly promptGain = { value: 1 };
  /** The glow deep in the engraved letters: brighter while she thinks. */
  private readonly promptGlow = { value: 0.3 };
  private promptBall: THREE.Mesh | null = null;
  private beaconGeometry!: THREE.BufferGeometry;
  /**
   * "You are here" (11-25, user): the group or topic you went into is ringed, with its name and
   * how many memories it holds pinned above the ring.
   */
  private readonly hereMarker = new THREE.Group();
  private hereRing!: THREE.LineSegments;
  private hereLabel!: CSS2DObject;
  private hereTarget: { center: THREE.Vector3; radius: number } | null = null;
  private hereAmount = 0;
  /** How far the memories of the group / topic you are in reach (set on entering it). */
  private levelReach = 0;
  private readonly beaconOn = new Float32Array(BEACON_SLOTS);
  private readonly beaconHover = new Float32Array(BEACON_SLOTS);
  /** What the pointer is over: a group's star, or a memory inside a topic. */
  private hovered: { kind: 'core' | 'galaxy' | 'cluster' | 'sub' | 'memory' | 'experience' | 'strip'; id: string } | null = null;
  /** The strip whose contents are open (it stops turning and stays lit while open). */
  openedStrip: 'memory' | 'delete' | null = null;
  private readonly stripFocus = { delete: 0, memory: 0 };
  private pointerAt: { x: number; y: number } | null = null;
  private wheelPush = 0;
  /** Set by the person trying it (11-23: too bright overall): multiplies every level's brightness and glow. */
  private look = { brightness: 0.75, glow: 0.6, threshold: 0.22 };
  /**
   * Neuron size per level (11-25, user: x5 is right for the innermost small balls, x1 for the whole
   * brain): the size slider changes the level you are in, and each level keeps its own.
   */
  private neuronSizes: Record<BrainLevel['kind'], number> = { brain: 1, cluster: 3, core: 1.5, galaxy: 2, sub: 5 };
  private coreGeometry!: THREE.BufferGeometry;
  private runnerGeometry!: THREE.BufferGeometry;
  private surfaceDots!: THREE.BufferGeometry;
  private surfaceLines!: THREE.BufferGeometry;
  private readonly surfaceRunners: Array<{ points: THREE.Vector3[]; start: number; duration: number; target: number; arrived: boolean }> = [];
  private readonly runners: Array<{ from: number; to: number; start: number; duration: number }> = [];
  private readonly ghosts: Array<{ object: CSS2DObject; index: number; until: number }> = [];
  private nextGhost = 2;
  private readonly hollowRing = new THREE.Group();
  /** Two 2/5 arcs around the sphere (11-23, user's sketch): resting, they circle while she thinks. */
  private readonly arcs = new THREE.Group();
  /** The strips always turn, at the speed they used to have only while she thought (11-23). */
  private readonly arcSpin = { a: 0, b: 0, drift: 0 };
  /** 1 normally, 2 while she thinks. */
  private readonly arcBoost = { target: 1, value: 1 };
  /** How visible each strip is right now (dimmed over the sphere's face). */
  private readonly stripShown: Record<'memory' | 'delete', number> = { delete: 1, memory: 1 };
  /** Short-lived lines from a strip to a memory it is looking at (11-23). */
  private readonly scans: Array<{ kind: 'memory' | 'delete'; from: THREE.Vector3; to: number; start: number }> = [];
  private scanLineGeometry!: THREE.BufferGeometry;
  private scanDotGeometry!: THREE.BufferGeometry;
  private nextScanLine = 0;
  private arcUpright!: THREE.Group;
  private arcFlat!: THREE.Group;
  private arcUprightSpin!: THREE.Group;
  /** Where the strips are (along -1..1, across -1..1, depth 0..1), in each strip's own frame. */
  private readonly stripPlace: Record<'memory' | 'delete', (along: number, across: number, depth: number) => THREE.Vector3> = {
    delete: () => new THREE.Vector3(), memory: () => new THREE.Vector3(),
  };
  private readonly stripLabels: CSS2DObject[] = [];
  /** Lines between a strip and a neuron, shown only while they exchange (11-23). */
  private readonly stripLinks: Array<{ kind: 'memory' | 'delete'; from: THREE.Vector3; index: number; neuron: THREE.Vector3; start: number; duration: number; onArrive?: () => void; arrived: boolean }> = [];
  private stripLineGeometry!: THREE.BufferGeometry;
  private stripDotGeometry!: THREE.BufferGeometry;
  /** New memories waiting on the memory strip (11-23): two days, then into the brain. */
  readonly pending: Array<{ id: string; text: string; summary: string; category: string; topic: string; permanent: PermanentGuess; created: number; along: number; across: number }> = [];
  /** Memories the guard took out, waiting for the user's word. */
  readonly holding: Array<{ index: number; along: number; across: number; reportDay: number; reminders: number }> = [];
  private readonly keptUntil = new Map<number, number>();
  /** Real memories (12-02): how many wait on each strip, drawn as dots; the page lists them. */
  private liveStrip = { delete: 0, memory: 0 };
  private pendingPoints!: THREE.Points;
  private holdingPoints!: THREE.Points;
  private pendingCount = 0;
  private nextScan = 0;
  private nextFind = 8;
  private arcFlatSpin!: THREE.Group;
  private labelRound = { level: '', shown: new Set<string>(), until: 0 };
  private fineLinkGeometry!: THREE.BufferGeometry;
  /** Per memory: the fine-link segments it is part of (hidden when it moves to another group). */
  private readonly fineLinkSegments = new Map<number, number[]>();
  /** Memories flying to a new group after an edit (11-23). */
  private moves: Array<{ index: number; from: THREE.Vector3; to: THREE.Vector3; start: number; duration: number; quiet?: boolean; lift?: THREE.Vector3 }> = [];
  /** Both ends of every fine link (memory indices), so links can follow memories that move. */
  private readonly fineLinkEnds: number[] = [];
  /** Each fine link's own brightness (links of scattered memories are hidden, then shown again). */
  private fineLinkBaseAlpha: Float32Array = new Float32Array(0);
  /** Fine links the user removed or that belonged to a moved / deleted memory. */
  private readonly removedFineLinks = new Set<number>();
  private newGroupCount = 0;
  /** Fine links by memory pair (smaller index first), to strengthen or remove them. */
  private readonly fineLinkByPair = new Map<string, number>();
  /** Links made after the start: by similarity on save, by being used together, or by hand (11-23). */
  private readonly dynamicLinks: Array<{ a: number; b: number; strength: number; born: number; source: 'similar' | 'together' | 'manual' }> = [];
  private dynamicLinkGeometry!: THREE.BufferGeometry;
  /** Simulated days (the trial page can fast-forward). */
  private brainDay = 0;
  /** Groups made by the user or by injection: removed again when left empty. */
  private readonly createdClusters = new Set<string>();
  /** The core flares up when thoughts arrive in it. */
  private coreFlare = 0;
  private lastLevelSwitch = -10;
  /** Where you are: whole brain › group › topic (read by the page's "you are here" line). */
  path: BrainLevel[] = [{ id: 'brain', kind: 'brain', name: '全脑' }];
  private selected: PlacedMemory | null = null;
  private theme: BrainTheme = 'amber';
  private frame = 0;
  private disposed = false;
  private pointerDown: { x: number; y: number } | null = null;
  private dragging = false;
  private readonly notes: Array<{ object: CSS2DObject; index: number }> = [];
  private readonly notedFlags: Float32Array;
  private lastNoteUpdate = 0;
  private readonly related = new Map<string, Array<{ id: string; strength: number }>>();

  constructor(private readonly container: HTMLElement, data: BrainData, private readonly options: BrainSceneOptions = {}) {
    this.layout = layoutBrain(data);
    // The radius is only known now (it grows with the memories).
    this.uniforms.hollowRadius.value = BRAIN_RADIUS * 0.8;
    this.uniforms.hollowSoft.value = BRAIN_RADIUS * 0.16;
    if (!options.live) for (const memory of this.layout.memories) memory.permanent ??= guessPermanent(memory.text) === 'yes';
    // Room for memories injected from the memory strip later (hidden until used).
    for (let i = 0; i < SPARE_SLOTS; i += 1) {
      const memory: PlacedMemory = { birth: 99, brainSpot: new THREE.Vector3(), clusterId: '', galaxyId: '', galaxySpot: new THREE.Vector3(), home: new THREE.Vector3(), id: `spare-${i}`, importance: 0.5, position: new THREE.Vector3(), summary: '', text: '' };
      this.layout.memoryIndex.set(memory.id, this.layout.memories.length);
      this.layout.memories.push(memory);
    }
    this.kit = takeRenderKit();
    this.renderer = this.kit.renderer;
    // setPixelRatio reallocates the canvas: only when the screen's ratio changed since last time.
    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    if (this.renderer.getPixelRatio() !== pixelRatio) { this.renderer.setPixelRatio(pixelRatio); this.kit.size = ''; }
    this.renderer.setClearColor(0x000000, 1);
    container.appendChild(this.renderer.domElement);
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.style.position = 'absolute';
    this.labelRenderer.domElement.style.inset = '0';
    this.labelRenderer.domElement.style.pointerEvents = 'none';
    container.appendChild(this.labelRenderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 3000);
    this.camera.position.set(0, 18, BRAIN_RADIUS * 3.1);
    this.controls = new TrackballControls(this.camera, this.renderer.domElement);
    this.controls.rotateSpeed = 2.4;
    this.controls.dynamicDampingFactor = 0.08;
    this.controls.panSpeed = 0.6;
    this.controls.minDistance = 1.5;
    // The wheel is ours: it zooms within a level and, past the edge, goes in or out a level.
    this.controls.noZoom = true;
    this.controls.maxDistance = BRAIN_RADIUS * 6;
    let settle = 0;
    this.controls.addEventListener('start', () => { this.dragging = true; });
    this.controls.addEventListener('end', () => {
      this.dragging = false;
      window.clearTimeout(settle);
      settle = window.setTimeout(() => this.options.onViewSettled?.(), 700);
    });

    this.uniforms.pixelRatio.value = this.renderer.getPixelRatio();
    this.pointMaterial = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: POINT_FRAGMENT, transparent: true, uniforms: this.uniforms, vertexShader: POINT_VERTEX });

    this.scene.add(this.root);
    this.activation = new Float32Array(this.layout.memories.length);
    this.warmth = new Float32Array(this.layout.memories.length);
    this.memoryBirth = new Float32Array(this.layout.memories.map((memory) => memory.birth));
    this.notedFlags = new Float32Array(this.layout.memories.length);
    for (const link of data.links) {
      this.related.set(link.a, [...(this.related.get(link.a) ?? []), { id: link.b, strength: link.strength }]);
      this.related.set(link.b, [...(this.related.get(link.b) ?? []), { id: link.a, strength: link.strength }]);
    }
    this.buildDust();
    this.buildShell();
    this.buildTraces();
    this.buildOrbits();
    this.buildCore();
    this.buildStreams(data);
    this.buildFineLinks(data);
    this.buildNebulae();
    this.buildMemories();
    this.buildSignals();
    this.buildAmbient();
    this.buildHollowRing();
    this.buildArcs();
    this.buildStripLinks();
    this.buildKeepingPoints();
    this.buildScanLines();
    this.buildSurfaceRunners();
    this.buildBeacons();
    this.buildHereMarker();
    this.buildLabels();
    this.buildNotes();
    const label = document.createElement('div');
    label.className = 'brain-label brain-label-memory';
    this.memoryLabel = new CSS2DObject(label);
    this.memoryLabel.visible = false;
    this.root.add(this.memoryLabel);
    this.applyTheme();

    this.composer = this.kit.composer;
    this.kit.renderPass.scene = this.scene;
    this.kit.renderPass.camera = this.camera;
    this.bloom = this.kit.bloom;
    this.bloom.strength = 0.95; this.bloom.radius = 0.55; this.bloom.threshold = 0.12;

    this.resize();
    window.addEventListener('resize', this.resize);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.onPointerLeave);
    // On the container, so the wheel also works over the note cards and labels.
    this.container.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
    this.placeForLevel(false);
    this.memSizeTarget = (SIZE_PIXELS.brain * this.levelViewDistance()) / 320;
    this.memSizeScale.value = this.memSizeTarget * this.neuronSizeHere();
    // Compile the shaders in the background (KHR_parallel_shader_compile) and start drawing when
    // they are ready, instead of compiling them all inside the first frame (12-02).
    void this.renderer.compileAsync(this.scene, this.camera)
      .catch(() => undefined)
      .then(() => { if (!this.disposed) this.loop(); });
  }

  // ---------- building ----------

  private addColorable(geometry: THREE.BufferGeometry, hues: number[], saturation: number[], lightness: number[]) {
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(hues.length * 3), 3));
    this.colorables.push({ geometry, hues: new Float32Array(hues), lightness: new Float32Array(lightness), saturation: new Float32Array(saturation) });
  }

  private pointCloud(positions: number[], sizes: number[], births: number[], shapes: number[], hues: number[], saturation: number[], lightness: number[], seed: number, material = this.pointMaterial) {
    const random = seededRandom(seed);
    const geometry = new THREE.BufferGeometry();
    const count = sizes.length;
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
    geometry.setAttribute('birth', new THREE.Float32BufferAttribute(births, 1));
    geometry.setAttribute('shape', new THREE.Float32BufferAttribute(shapes, 1));
    geometry.setAttribute('phase', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => random()), 1));
    geometry.setAttribute('activation', new THREE.Float32BufferAttribute(new Float32Array(count), 1));
    geometry.setAttribute('noted', new THREE.Float32BufferAttribute(new Float32Array(count), 1));
    geometry.setAttribute('away', new THREE.Float32BufferAttribute(new Float32Array(count), 1));
    this.addColorable(geometry, hues, saturation, lightness);
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    return points;
  }

  /** The point material with some of its uniforms replaced (its own gain or twinkle). */
  private pointMaterialWith(own: Record<string, { value: number }>) {
    return new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: POINT_FRAGMENT, transparent: true, uniforms: { ...this.uniforms, ...own }, vertexShader: POINT_VERTEX });
  }

  private galaxyHueOffset(hue: number) {
    return (hue - 0.1) * 0.35;
  }

  /** Faint far-away dust for depth. */
  private buildDust() {
    const random = seededRandom(3);
    const positions: number[] = []; const sizes: number[] = []; const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    for (let i = 0; i < 2600; i += 1) {
      const direction = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      const r = BRAIN_RADIUS * (2.2 + random() * 4);
      positions.push(direction.x * r, direction.y * r, direction.z * r);
      sizes.push(0.6 + random() * 1.4);
      hues.push((random() - 0.5) * 0.08); sat.push(0.3); light.push(0.05 + random() * 0.07);
    }
    this.scene.add(this.pointCloud(positions, sizes, sizes.map(() => -1), sizes.map(() => 0), hues, sat, light, 4));
  }

  /** The shell: fragments gathered around the galaxies, so the sphere emerges without being drawn. */
  private buildShell() {
    const random = seededRandom(5);
    const positions: number[] = []; const sizes: number[] = []; const births: number[] = []; const shapes: number[] = [];
    const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    const anchors = this.layout.galaxies;
    for (let i = 0; i < 9000; i += 1) {
      let direction = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      const anchor = anchors[Math.floor(random() * anchors.length)];
      // Most fragments lean towards a galaxy: dense patches with gaps between, like the film's shell.
      if (random() < 0.7) direction = direction.lerp(anchor.center.clone().normalize(), 0.35 + random() * 0.45).normalize();
      const r = BRAIN_RADIUS * (0.96 + random() * 0.16) + (random() < 0.15 ? (random() - 0.5) * 14 : 0);
      positions.push(direction.x * r, direction.y * r, direction.z * r);
      const card = random() < 0.22;
      shapes.push(card ? 1 : 0);
      sizes.push(card ? 0.5 + random() * 0.9 : 0.18 + random() * 0.45);
      births.push(random());
      hues.push(this.galaxyHueOffset(anchor.hue) + (random() - 0.5) * 0.03); sat.push(0.95); light.push(0.32 + random() * 0.25);
    }
    this.root.add(this.pointCloud(positions, sizes, births, shapes, hues, sat, light, 6));
  }

  /** Circuit-board traces on the shell: short right-angled paths. */
  private buildTraces() {
    const random = seededRandom(8);
    const positions: number[] = []; const alphas: number[] = []; const births: number[] = [];
    const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    for (let i = 0; i < 420; i += 1) {
      const anchor = this.layout.galaxies[Math.floor(random() * this.layout.galaxies.length)];
      let point = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize()
        .lerp(anchor.center.clone().normalize(), 0.3 + random() * 0.5).normalize().multiplyScalar(BRAIN_RADIUS * (0.98 + random() * 0.12));
      const radius = point.length();
      const normal = point.clone().normalize();
      const helper = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(normal, helper).normalize();
      const v = new THREE.Vector3().crossVectors(normal, u).normalize();
      const steps = 2 + Math.floor(random() * 4);
      const birth = random();
      const alpha = 0.1 + random() * 0.22;
      for (let s = 0; s < steps; s += 1) {
        const axis = s % 2 === 0 ? u : v;
        const next = point.clone().addScaledVector(axis, (random() < 0.5 ? -1 : 1) * (0.6 + random() * 2.2)).setLength(radius);
        positions.push(point.x, point.y, point.z, next.x, next.y, next.z);
        for (let k = 0; k < 2; k += 1) { alphas.push(alpha); births.push(birth); hues.push(this.galaxyHueOffset(anchor.hue)); sat.push(0.95); light.push(0.5); }
        point = next;
      }
    }
    this.root.add(this.lineSegments(positions, alphas, births, hues, sat, light, { flow: false, hollow: true }));
  }

  private lineSegments(positions: number[], alphas: number[], births: number[], hues: number[], sat: number[], light: number[], options: { flow: boolean; near?: number; far?: number; hollow?: boolean }) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('alpha', new THREE.Float32BufferAttribute(alphas, 1));
    geometry.setAttribute('birth', new THREE.Float32BufferAttribute(births, 1));
    this.addColorable(geometry, hues, sat, light);
    const uniforms = { ...this.uniforms, farFade: { value: options.far ?? 0 }, flow: { value: options.flow ? 1 : 0 }, hollowSelf: { value: options.hollow ? 1 : 0 }, nearFade: { value: options.near ?? 0 } };
    const material = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: LINE_FRAGMENT, transparent: true, uniforms, vertexShader: LINE_VERTEX });
    const lines = new THREE.LineSegments(geometry, material);
    lines.frustumCulled = false;
    return lines;
  }

  /** Broken orbit rings around the core, some dashed. */
  private buildOrbits() {
    const random = seededRandom(9);
    const rings = [0.3, 0.42, 0.55, 0.66, 1.04, 1.12];
    rings.forEach((scale, r) => {
      const positions: number[] = []; const alphas: number[] = []; const births: number[] = [];
      const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
      const radius = BRAIN_RADIUS * scale;
      const start = random() * Math.PI * 2;
      const span = Math.PI * (0.7 + random() * 1.1);
      const dashed = r % 2 === 1;
      const segments = 220;
      for (let s = 0; s < segments; s += 1) {
        if (dashed && s % 3 === 2) continue;
        const a0 = start + (s / segments) * span; const a1 = start + ((s + 1) / segments) * span;
        positions.push(Math.cos(a0) * radius, 0, Math.sin(a0) * radius, Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
        const fade = Math.sin((s / segments) * Math.PI); // ends fade out
        for (let k = 0; k < 2; k += 1) { alphas.push((scale > 1 ? 0.35 : 0.6) * fade); births.push(-1); hues.push(0); sat.push(0.9); light.push(0.55); }
      }
      const ring = this.lineSegments(positions, alphas, births, hues, sat, light, { flow: false });
      ring.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
      ring.userData.spin = (random() - 0.5) * 0.12;
      this.orbitGroup.add(ring);
    });
    this.root.add(this.orbitGroup);
  }

  /** Her self: a dense bright core with small rings. */
  private buildCore() {
    const random = seededRandom(10);
    const positions: number[] = []; const sizes: number[] = []; const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    for (let i = 0; i < 700; i += 1) {
      const direction = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      const r = Math.abs((random() + random() + random() - 1.5)) * 4.2;
      positions.push(direction.x * r, direction.y * r, direction.z * r);
      sizes.push(0.25 + random() * 0.6);
      hues.push((random() - 0.5) * 0.03); sat.push(0.85); light.push(0.55 + random() * 0.2);
    }
    const corePoints = this.pointCloud(positions, sizes, sizes.map(() => -1), sizes.map(() => 0), hues, sat, light, 12, this.pointMaterialWith({ selfGain: this.coreFade }));
    this.coreGeometry = corePoints.geometry;
    // 11-24 (user): the bright light at the centre becomes a golden ball of her prompt; the old glow stays only as data for the flare.
    corePoints.visible = false;
    this.coreGroup.add(corePoints);
    this.buildPromptBall();
    [4.6, 6.4, 8.6].forEach((radius, i) => {
      const positions2: number[] = []; const alphas: number[] = []; const births: number[] = []; const h: number[] = []; const s2: number[] = []; const l2: number[] = [];
      const segments = 120;
      for (let s = 0; s < segments; s += 1) {
        const a0 = (s / segments) * Math.PI * 2; const a1 = ((s + 1) / segments) * Math.PI * 2;
        positions2.push(Math.cos(a0) * radius, 0, Math.sin(a0) * radius, Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
        for (let k = 0; k < 2; k += 1) { alphas.push(0.85); births.push(-1); h.push(0); s2.push(0.8); l2.push(0.6); }
      }
      const ring = this.lineSegments(positions2, alphas, births, h, s2, l2, { flow: false });
      ring.rotation.set(i * 0.9 + 0.3, i * 0.6, i * 1.3);
      ring.userData.spin = 0.25 + i * 0.12;
      // Its own brightness (level brightness × the core's fade), set every frame.
      (ring.material as THREE.ShaderMaterial).uniforms.levelGain = this.coreRingGain;
      this.coreGroup.add(ring);
    });
    this.root.add(this.coreGroup);
  }

  /**
   * Her prompt wrapped round a ball, line after line like writing on a globe (11-24, user: gold).
   * From the whole brain it is a small golden sphere of specks; close up the characters can be read.
   */
  private buildPromptBall() {
    // The engraving, drawn flat (longitude across, latitude down) and wrapped round the ball:
    // red = inside the letters, green = their lit upper edge. Rows only round the middle, where
    // letters keep their shape; the rest is plain gold (11-24: no rings).
    const text = (this.options.coreText?.trim() || CORE_PROMPT).replace(/\s/gu, '');
    // The same words give the same picture: kept for the next brain (12-02: making it took ~0.4 s).
    const kept = engravingCache?.text === text ? engravingCache.canvas : null;
    const canvas = kept ?? document.createElement('canvas');
    if (!kept) this.drawEngraving(canvas, text);
    engravingCache = { canvas, text };
    const engraving = new THREE.CanvasTexture(canvas);
    engraving.anisotropy = 8;
    const material = new THREE.ShaderMaterial({ fragmentShader: GOLD_FRAGMENT, uniforms: { engraving: { value: engraving }, gain: this.promptGain, glow: this.promptGlow }, vertexShader: GOLD_VERTEX });
    this.promptBall = new THREE.Mesh(new THREE.SphereGeometry(3.1, 96, 64), material);
    this.coreGroup.add(this.promptBall);
  }

  private drawEngraving(canvas: HTMLCanvasElement, text: string) {
    canvas.width = 2048; canvas.height = 1024;
    // Read back below: a canvas kept on the CPU side makes that cheap.
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.fillStyle = '#000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const font = "bold 46px 'Microsoft YaHei', 'PingFang SC', sans-serif";
    context.font = font;
    context.textBaseline = 'middle';
    const rows = 8; const top = 300; const rowHeight = (1024 - top * 2) / rows;
    let offset = 0;
    for (let row = 0; row < rows; row += 1) {
      const y = top + (row + 0.5) * rowHeight;
      // Each row starts where the last stopped, so the whole prompt runs on round the ball.
      let line = '';
      while (context.measureText(line).width < canvas.width + 60) { line += text[offset % text.length]; offset += 1; }
      // The lip: the same letters a little up and left, in green; then the grooves in red over them.
      context.fillStyle = '#00ff00';
      context.fillText(line, -2, y - 2);
      context.fillStyle = '#ff0000';
      context.globalCompositeOperation = 'source-over';
      context.fillText(line, 0, y);
    }
    // Keep only the lip where it is not inside a letter.
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < image.data.length; i += 4) if (image.data[i] > 40) image.data[i + 1] = 0;
    context.putImageData(image, 0, 0);
  }

  /** Links between categories bundled into a few streams of light (through near the core), and each galaxy tied to the core. */
  private buildStreams(data: BrainData) {
    const random = seededRandom(13);
    const galaxyOf = new Map(this.layout.memories.map((memory) => [memory.id, memory.galaxyId]));
    const pairs = new Map<string, number>();
    for (const link of data.links) {
      const a = galaxyOf.get(link.a); const b = galaxyOf.get(link.b);
      if (!a || !b || a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    const byId = new Map(this.layout.galaxies.map((galaxy) => [galaxy.id, galaxy]));
    const positions: number[] = []; const alphas: number[] = []; const births: number[] = []; const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    const strand = (from: THREE.Vector3, to: THREE.Vector3, bend: THREE.Vector3, alpha: number, hue: number) => {
      const curve = new THREE.QuadraticBezierCurve3(from, bend, to);
      const points = curve.getPoints(48);
      for (let i = 0; i < points.length - 1; i += 1) {
        positions.push(points[i].x, points[i].y, points[i].z, points[i + 1].x, points[i + 1].y, points[i + 1].z);
        const fade = Math.sin((i / points.length) * Math.PI) * 0.6 + 0.4;
        for (let k = 0; k < 2; k += 1) { alphas.push(alpha * fade); births.push(random() * 0.3); hues.push(hue); sat.push(0.9); light.push(0.5); }
      }
    };
    const jitter = (scale: number) => new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(scale);
    for (const [key, count] of pairs) {
      const [a, b] = key.split('|').map((id) => byId.get(id)!);
      const strands = Math.min(7, 2 + Math.round(count / 3));
      for (let s = 0; s < strands; s += 1) {
        const bend = a.center.clone().add(b.center).multiplyScalar(0.28).add(jitter(8));
        strand(a.center.clone().add(jitter(a.radius * 0.5)), b.center.clone().add(jitter(b.radius * 0.5)), bend, 0.22, this.galaxyHueOffset((a.hue + b.hue) / 2));
      }
    }
    for (const galaxy of this.layout.galaxies) {
      for (let s = 0; s < 4; s += 1) {
        strand(galaxy.center.clone().add(jitter(galaxy.radius * 0.4)), jitter(3), galaxy.center.clone().multiplyScalar(0.45).add(jitter(10)), 0.28, this.galaxyHueOffset(galaxy.hue));
      }
    }
    this.root.add(this.lineSegments(positions, alphas, births, hues, sat, light, { flow: true }));
  }

  /** Lines between single memories: only seen when you are close. */
  private buildFineLinks(data: BrainData) {
    const positions: number[] = []; const alphas: number[] = []; const births: number[] = []; const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    const galaxyHue = new Map(this.layout.galaxies.map((galaxy) => [galaxy.id, galaxy.hue]));
    for (const link of data.links) {
      const a = this.layout.memories[this.layout.memoryIndex.get(link.a) ?? -1];
      const b = this.layout.memories[this.layout.memoryIndex.get(link.b) ?? -1];
      if (!a || !b || a.clusterId !== b.clusterId) continue;
      const segment = positions.length / 6;
      const ia = this.layout.memoryIndex.get(link.a)!; const ib = this.layout.memoryIndex.get(link.b)!;
      this.fineLinkByPair.set(ia < ib ? `${ia}|${ib}` : `${ib}|${ia}`, segment);
      this.fineLinkEnds.push(ia, ib);
      for (const id of [link.a, link.b]) {
        const index = this.layout.memoryIndex.get(id)!;
        this.fineLinkSegments.set(index, [...(this.fineLinkSegments.get(index) ?? []), segment]);
      }
      positions.push(a.position.x, a.position.y, a.position.z, b.position.x, b.position.y, b.position.z);
      const birth = Math.max(a.birth, b.birth);
      for (let k = 0; k < 2; k += 1) { alphas.push(0.25 + link.strength * 0.35); births.push(birth); hues.push(this.galaxyHueOffset(galaxyHue.get(a.galaxyId) ?? 0.1)); sat.push(0.8); light.push(0.6); }
    }
    const fine = this.lineSegments(positions, alphas, births, hues, sat, light, { far: 34, flow: false, near: 10 });
    this.fineLinkGeometry = fine.geometry;
    this.fineLinkBaseAlpha = Float32Array.from(alphas);
    this.root.add(fine);
    const dynamic = new THREE.BufferGeometry();
    dynamic.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DYNAMIC_LINK_SLOTS * 6), 3));
    dynamic.setAttribute('color', new THREE.BufferAttribute(new Float32Array(DYNAMIC_LINK_SLOTS * 6), 3));
    dynamic.setDrawRange(0, 0);
    const dynamicLines = new THREE.LineSegments(dynamic, new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, vertexColors: true }));
    dynamicLines.frustumCulled = false;
    this.dynamicLinkGeometry = dynamic;
    this.root.add(dynamicLines);
  }

  private buildMemories() {
    const positions: number[] = []; const sizes: number[] = []; const shapes: number[] = []; const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    const galaxyHue = new Map(this.layout.galaxies.map((galaxy) => [galaxy.id, galaxy.hue]));
    for (const memory of this.layout.memories) {
      positions.push(memory.position.x, memory.position.y, memory.position.z);
      // The made-up past: birth 1 is today, 0 is four months ago.
      memory.bornDay ??= -Math.round((1 - Math.max(0, memory.birth)) * 120);
      shapes.push(this.shapeOf(memory));
      sizes.push(this.sizeOf(memory));
      hues.push(this.galaxyHueOffset(galaxyHue.get(memory.galaxyId) ?? 0.1)); sat.push(0.95); light.push(0.3 + memory.importance * 0.22);
    }
    const points = this.pointCloud(positions, sizes, Array.from(this.memoryBirth), shapes, hues, sat, light, 14, this.pointMaterialWith({ maxPointSize: this.memCap, selfGain: this.memGain, sizeScale: this.memSizeScale, twinkle: this.memoryTwinkle }));
    this.memoryGeometry = points.geometry;
    this.root.add(points);
  }

  /** A faint cloud in each galaxy's disc, so a galaxy reads as one body of light. */
  private buildNebulae() {
    const random = seededRandom(15);
    const positions: number[] = []; const sizes: number[] = []; const births: number[] = []; const hues: number[] = []; const sat: number[] = []; const light: number[] = [];
    for (const galaxy of this.layout.galaxies) {
      const helper = Math.abs(galaxy.normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(galaxy.normal, helper).normalize();
      const v = new THREE.Vector3().crossVectors(galaxy.normal, u).normalize();
      for (let i = 0; i < 900; i += 1) {
        // Spiral arms: denser near the middle and along two or three arms.
        const r = galaxy.radius * Math.sqrt(random()) * 1.05;
        const arm = Math.floor(random() * 3) * ((Math.PI * 2) / 3);
        const angle = arm + r * 0.18 + (random() - 0.5) * (0.9 - r / galaxy.radius * 0.5);
        const point = galaxy.center.clone()
          .addScaledVector(u, Math.cos(angle) * r)
          .addScaledVector(v, Math.sin(angle) * r)
          // Thick in the middle, thinner towards the rim, like a galaxy's bulge.
          .addScaledVector(galaxy.normal, (random() + random() + random() - 1.5) * galaxy.radius * 0.32 * (1 - 0.6 * r / galaxy.radius));
        positions.push(point.x, point.y, point.z);
        sizes.push(0.35 + random() * 0.9);
        births.push(random());
        hues.push(this.galaxyHueOffset(galaxy.hue) + (random() - 0.5) * 0.02); sat.push(0.9); light.push(0.18 + (1 - r / galaxy.radius) * 0.22);
      }
    }
    this.root.add(this.pointCloud(positions, sizes, births, sizes.map(() => 0), hues, sat, light, 16, this.pointMaterialWith({ selfGain: this.nebulaGain })));
  }

  /**
   * The edge of the opening, Jarvis-style: a broken main ring, counter-turning outer arcs, fine
   * tick marks with longer ones at intervals, a faint dotted inner ring and a few bright nodes.
   * It always faces the viewer and only shows on the whole brain.
   */
  private buildHereMarker() {
    // A dashed circle with four short ticks pointing in: it always faces you.
    const points: THREE.Vector3[] = [];
    const segments = 96;
    for (let k = 0; k < segments; k += 1) {
      if (k % 6 === 5) continue;
      const a0 = (k / segments) * Math.PI * 2; const a1 = ((k + 1) / segments) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(a0), Math.sin(a0), 0), new THREE.Vector3(Math.cos(a1), Math.sin(a1), 0));
    }
    for (let q = 0; q < 4; q += 1) {
      const a = (q / 4) * Math.PI * 2 + Math.PI / 4;
      points.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0), new THREE.Vector3(Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0));
    }
    this.hereRing = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, transparent: true }));
    this.hereRing.frustumCulled = false;
    this.hereMarker.add(this.hereRing);
    const element = document.createElement('div');
    element.className = 'brain-label brain-label-here';
    this.hereLabel = new CSS2DObject(element);
    // Pinned at the ring's upper right (above it is the page's own "current place" line).
    this.hereLabel.center.set(0, 1);
    this.hereMarker.add(this.hereLabel);
    this.root.add(this.hereMarker);
  }

  /** Points the "you are here" ring at the group or topic you are in (none on the whole brain or at the core). */
  private placeHereMarker() {
    const last = this.path[this.path.length - 1];
    const memoriesIn = (test: (memory: PlacedMemory) => boolean) => this.layout.memories.filter((memory) => memory.birth <= this.uniforms.growth.value && test(memory)).length;
    if (last.kind === 'galaxy') {
      const galaxy = this.layout.galaxies.find((item) => item.id === last.id)!;
      this.hereTarget = { center: galaxy.center.clone(), radius: Math.max(galaxy.radius * 0.92, this.levelReach * 1.04) };
      this.hereLabel.element.innerHTML = '<small>你在这个大类</small><b></b><span></span>';
      this.hereLabel.element.querySelector('b')!.textContent = galaxy.name;
      this.hereLabel.element.querySelector('span')!.textContent = `${galaxy.clusterIds.length} 个话题 · ${memoriesIn((memory) => memory.galaxyId === galaxy.id)} 条记忆`;
    } else if (last.kind === 'cluster') {
      const cluster = this.layout.clusters.get(last.id)!;
      const galaxy = this.layout.galaxies.find((item) => item.id === cluster.galaxyId);
      this.hereTarget = { center: cluster.center.clone(), radius: Math.max(cluster.radius, this.levelReach * 1.04) };
      this.hereLabel.element.innerHTML = '<small></small><b></b><span></span>';
      this.hereLabel.element.querySelector('small')!.textContent = `你在 ${galaxy?.name ?? ''} 的话题`;
      this.hereLabel.element.querySelector('b')!.textContent = cluster.name;
      this.hereLabel.element.querySelector('span')!.textContent = cluster.subIds.length
        ? `${cluster.subIds.length} 件事 · ${memoriesIn((memory) => memory.clusterId === cluster.id)} 条记忆`
        : `${memoriesIn((memory) => memory.clusterId === cluster.id)} 条记忆`;
    } else if (last.kind === 'sub') {
      const sub = this.layout.subs.get(last.id)!;
      const cluster = this.layout.clusters.get(sub.clusterId);
      this.hereTarget = { center: sub.center.clone(), radius: Math.max(sub.radius, this.levelReach * 1.06) };
      this.hereLabel.element.innerHTML = '<small></small><b></b><span></span>';
      this.hereLabel.element.querySelector('small')!.textContent = `你在 ${cluster?.name ?? ''} 里的一件事`;
      this.hereLabel.element.querySelector('b')!.textContent = sub.name;
      this.hereLabel.element.querySelector('span')!.textContent = `${memoriesIn((memory) => memory.subId === sub.id)} 条记忆`;
    } else this.hereTarget = null;
  }

  private updateHereMarker(dt: number, now: number) {
    this.hereAmount += ((this.hereTarget && !this.tween ? 1 : 0) - this.hereAmount) * Math.min(1, dt * 3);
    this.hereMarker.visible = this.hereAmount > 0.02;
    if (!this.hereMarker.visible || !this.hereTarget) { this.hereLabel.element.style.opacity = '0'; return; }
    this.hereMarker.position.copy(this.hereTarget.center);
    this.hereMarker.quaternion.copy(this.camera.quaternion);
    // Breathes a little, so it reads as a marker, not part of the brain.
    const scale = this.hereTarget.radius * (1 + Math.sin(now * 1.6) * 0.015);
    this.hereRing.scale.setScalar(scale);
    this.hereRing.rotation.z = now * 0.12;
    const material = this.hereRing.material as THREE.LineBasicMaterial;
    material.color.setHSL(THEME_HUE[this.theme], 0.85, 0.7).multiplyScalar(this.look.brightness * 1.5);
    material.opacity = 0.75 * this.hereAmount;
    this.hereLabel.position.set(scale * 0.74, scale * 0.74, 0);
    this.hereLabel.element.style.opacity = String(this.hereAmount);
  }

  private buildHollowRing() {
    const r = BRAIN_RADIUS * 0.8;
    const random = seededRandom(21);
    const layer = (build: (push: (a: THREE.Vector3, b: THREE.Vector3, brightness: number) => void) => void, spin: number) => {
      const positions: number[] = []; const colors: number[] = [];
      build((a, b, brightness) => { positions.push(a.x, a.y, a.z, b.x, b.y, b.z); colors.push(brightness, brightness, brightness, brightness, brightness, brightness); });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      const material = new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, opacity: 1, transparent: true, vertexColors: true });
      const lines = new THREE.LineSegments(geometry, material);
      lines.userData.spin = spin;
      lines.frustumCulled = false;
      this.hollowRing.add(lines);
    };
    const at = (radius: number, angle: number) => new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
    const arc = (push: (a: THREE.Vector3, b: THREE.Vector3, brightness: number) => void, radius: number, from: number, to: number, brightness: number) => {
      const steps = Math.max(2, Math.round((to - from) * 40));
      for (let k = 0; k < steps; k += 1) push(at(radius, from + ((to - from) * k) / steps), at(radius, from + ((to - from) * (k + 1)) / steps), brightness);
    };
    // Main ring, broken into pieces of different lengths.
    layer((push) => {
      let angle = 0;
      while (angle < Math.PI * 2) {
        const length = 0.15 + random() * 0.6;
        arc(push, r, angle, Math.min(Math.PI * 2, angle + length), 0.75 + random() * 0.25);
        angle += length + 0.04 + random() * 0.12;
      }
    }, 0.05);
    // Outer arcs, turning the other way.
    layer((push) => {
      for (let i = 0; i < 4; i += 1) { const from = (i / 4) * Math.PI * 2 + random() * 0.6; arc(push, r * 1.045, from, from + 0.5 + random() * 0.7, 0.55); }
      for (let i = 0; i < 3; i += 1) { const from = random() * Math.PI * 2; arc(push, r * 1.075, from, from + 0.25 + random() * 0.4, 0.35); }
    }, -0.08);
    // Tick marks, every eighth longer.
    layer((push) => {
      for (let i = 0; i < 180; i += 1) {
        const angle = (i / 180) * Math.PI * 2;
        const long = i % 8 === 0;
        push(at(r * (long ? 0.955 : 0.972), angle), at(r * 0.99, angle), long ? 0.7 : 0.32);
      }
    }, 0.02);
    // Faint dotted inner ring.
    layer((push) => {
      for (let i = 0; i < 120; i += 1) { const angle = (i / 120) * Math.PI * 2; arc(push, r * 0.92, angle, angle + 0.018, 0.28); }
    }, -0.03);
    // Bright nodes on the main ring.
    const nodes = new THREE.BufferGeometry();
    const nodePositions: number[] = []; const nodeSizes: number[] = []; const nodeColors: number[] = [];
    for (let i = 0; i < 7; i += 1) { const p = at(r, random() * Math.PI * 2); nodePositions.push(p.x, p.y, p.z); nodeSizes.push(1.4 + random() * 1.2); nodeColors.push(1.6, 1.4, 1.0); }
    nodes.setAttribute('position', new THREE.Float32BufferAttribute(nodePositions, 3));
    nodes.setAttribute('size', new THREE.Float32BufferAttribute(nodeSizes, 1));
    nodes.setAttribute('color', new THREE.Float32BufferAttribute(nodeColors, 3));
    const nodePoints = new THREE.Points(nodes, new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX }));
    nodePoints.userData.spin = 0.05;
    nodePoints.frustumCulled = false;
    this.hollowRing.add(nodePoints);
    this.scene.add(this.hollowRing);
  }

  /** 0..1, how much the opening hides this point (same shape as in the shaders). */
  private hollowHide(point: THREE.Vector3) {
    const amount = this.uniforms.hollowAmount.value;
    if (amount < 0.01 || point.length() < 7) return 0;
    const rel = point.clone().sub(this.uniforms.hollowOrigin.value);
    const along = rel.dot(this.uniforms.hollowDir.value);
    const perp = rel.sub(this.uniforms.hollowDir.value.clone().multiplyScalar(along)).length();
    const r = this.uniforms.hollowRadius.value; const soft = this.uniforms.hollowSoft.value;
    const t = Math.min(1, Math.max(0, (perp - (r - soft)) / soft));
    return amount * (1 - t * t * (3 - 2 * t));
  }

  private insideHollow(point: THREE.Vector3) {
    const rel = point.clone().sub(this.uniforms.hollowOrigin.value);
    const along = rel.dot(this.uniforms.hollowDir.value);
    return rel.sub(this.uniforms.hollowDir.value.clone().multiplyScalar(along)).length() < this.uniforms.hollowRadius.value;
  }

  /**
   * One arc as a slab of the Jarvis shell (11-23, user's cut-out of the film's sphere): 144 degrees
   * of a thick curved piece of shell hugging the sphere, made of dense fragments — points of light,
   * small data cards, right-angled circuit lines, broken long lines along it and streaks flying
   * off — with ragged edges and a faint dark backing, so it reads as a solid piece. `place` maps
   * (along -1..1, across -1..1, depth 0..1) to a point.
   */
  private buildShellSlab(place: (along: number, across: number, depth: number) => THREE.Vector3, seed: number) {
    const random = seededRandom(seed);
    const group = new THREE.Group();
    // Ragged edges: how far across the slab reaches varies along it.
    const reach = (along: number) => 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(along * 13 + seed) * Math.sin(along * 31 + seed * 0.7));
    // Ends fade out.
    const endFade = (along: number) => Math.min(1, (1 - Math.abs(along)) / 0.16);
    const pick = () => {
      for (;;) {
        const along = random() * 2 - 1; const across = random() * 2 - 1;
        if (Math.abs(across) < reach(along)) return { across, along, depth: random() ** 0.8 };
      }
    };
    // Fragments: points of light and small cards.
    const positions: number[] = []; const sizes: number[] = []; const colors: number[] = []; const shapes: number[] = [];
    for (let i = 0; i < 2200; i += 1) {
      const { along, across, depth } = pick();
      const point = place(along, across, depth);
      positions.push(point.x, point.y, point.z);
      const card = random() < 0.16;
      shapes.push(card ? 1 : 0);
      sizes.push(card ? 0.7 + random() * 1.3 : 0.25 + random() * 0.75);
      const glow = (0.35 + random() * 1.0) * endFade(along) * (1 - Math.abs(across) * 0.35);
      colors.push(glow, glow, glow);
    }
    const fragmentGeometry = new THREE.BufferGeometry();
    fragmentGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    fragmentGeometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
    fragmentGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    fragmentGeometry.setAttribute('shape', new THREE.Float32BufferAttribute(shapes, 1));
    const fragments = new THREE.Points(fragmentGeometry, new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SLAB_FRAGMENT, transparent: true,
      uniforms: { opacity: { value: 1 }, pixelRatio: this.uniforms.pixelRatio, tint: { value: new THREE.Color() } }, vertexShader: SLAB_VERTEX,
    }));
    fragments.frustumCulled = false;
    fragments.userData.slabPoints = true;
    // Lines: circuit traces, broken long lines along it, streaks flying off.
    const linePositions: number[] = []; const lineColors: number[] = [];
    const push = (a: THREE.Vector3, b: THREE.Vector3, brightness: number) => { linePositions.push(a.x, a.y, a.z, b.x, b.y, b.z); lineColors.push(brightness, brightness, brightness, brightness, brightness, brightness); };
    for (let i = 0; i < 260; i += 1) {
      let { along, across, depth } = pick();
      const brightness = (0.25 + random() * 0.6) * endFade(along);
      const steps = 2 + Math.floor(random() * 4);
      for (let k = 0; k < steps; k += 1) {
        const next = k % 2 === 0
          ? { across, along: Math.max(-1, Math.min(1, along + (random() - 0.5) * 0.12)), depth }
          : { across: Math.max(-1, Math.min(1, across + (random() - 0.5) * 0.5)), along, depth };
        push(place(along, across, depth), place(next.along, next.across, next.depth), brightness);
        ({ along, across, depth } = next);
      }
    }
    for (let k = 0; k < 10; k += 1) {
      const across = (random() * 2 - 1) * 0.8; const depth = random();
      let along = -1;
      while (along < 1) {
        const length = 0.04 + random() * 0.22;
        const to = Math.min(1, along + length);
        const steps = Math.max(2, Math.round(length * 40));
        for (let j = 0; j < steps; j += 1) {
          const a0 = along + ((to - along) * j) / steps; const a1 = along + ((to - along) * (j + 1)) / steps;
          push(place(a0, across, depth), place(a1, across, depth), 0.45 * endFade(a0));
        }
        along = to + 0.02 + random() * 0.12;
      }
    }
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    lineGeometry.setAttribute('color', new THREE.Float32BufferAttribute(lineColors, 3));
    const lines = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, vertexColors: true }));
    lines.frustumCulled = false;
    // A faint dark backing, so the slab reads as a solid piece in front of the sphere.
    const along = 60; const across = 6;
    const backPositions: number[] = []; const backIndex: number[] = [];
    for (let i = 0; i <= along; i += 1) {
      for (let j = 0; j <= across; j += 1) {
        const point = place(i / along * 2 - 1, (j / across * 2 - 1) * 0.78, 0.35);
        backPositions.push(point.x, point.y, point.z);
      }
    }
    for (let i = 0; i < along; i += 1) {
      for (let j = 0; j < across; j += 1) {
        const a = i * (across + 1) + j; const b = a + across + 1;
        backIndex.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const backGeometry = new THREE.BufferGeometry();
    backGeometry.setAttribute('position', new THREE.Float32BufferAttribute(backPositions, 3));
    backGeometry.setIndex(backIndex);
    const back = new THREE.Mesh(backGeometry, new THREE.MeshBasicMaterial({ color: 0x05060a, depthWrite: false, opacity: 0.5, side: THREE.DoubleSide, transparent: true }));
    back.frustumCulled = false;
    back.renderOrder = -1;
    back.userData.backing = true;
    group.add(back, lines, fragments);
    return group;
  }

  private buildArcs() {
    const r = BRAIN_RADIUS;
    const span = (Math.PI * 2 * 0.4) / 2;
    // Upright, on the left: the memory strip (11-23). New memories come from it.
    this.arcUpright = new THREE.Group();
    this.stripPlace.memory = (along, across, depth) => {
      const lat = along * span; const w = across * 0.17; const radius = r * (1.34 + depth * 0.2);
      return new THREE.Vector3(-Math.cos(lat) * Math.cos(w), Math.sin(lat), Math.cos(lat) * Math.sin(w)).multiplyScalar(radius);
    };
    this.arcUprightSpin = this.buildShellSlab(this.stripPlace.memory, 31);
    this.arcUpright.add(this.arcUprightSpin);
    // Lying around the waist: the deletion strip. Deleted memories go to it.
    this.arcFlat = new THREE.Group();
    this.stripPlace.delete = (along, across, depth) => {
      const lon = along * span; const w = across * 0.14; const radius = r * (1.3 + depth * 0.18);
      return new THREE.Vector3(Math.sin(lon) * Math.cos(w), Math.sin(w), Math.cos(lon) * Math.cos(w)).multiplyScalar(radius);
    };
    this.arcFlatSpin = this.buildShellSlab(this.stripPlace.delete, 37);
    // Small names at one end of each.
    for (const [kind, text] of [['memory', '记忆'], ['delete', '删除']] as const) {
      const element = document.createElement('div');
      element.className = 'brain-strip-label';
      element.textContent = text;
      const label = new CSS2DObject(element);
      label.position.copy(this.stripPlace[kind](kind === 'memory' ? 0.92 : 0.95, 0, 1).multiplyScalar(1.04));
      (kind === 'memory' ? this.arcUprightSpin : this.arcFlatSpin).add(label);
      this.stripLabels.push(label);
    }
    this.arcFlat.add(this.arcFlatSpin);
    this.arcFlat.rotation.x = 0.3;
    this.arcFlat.position.y = -r * 0.06;
    this.arcs.add(this.arcUpright, this.arcFlat);
    this.scene.add(this.arcs);
  }

  private buildStripLinks() {
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STRIP_LINK_SLOTS * STRIP_LINK_STEPS * 6), 3));
    lines.setAttribute('color', new THREE.BufferAttribute(new Float32Array(STRIP_LINK_SLOTS * STRIP_LINK_STEPS * 6), 3));
    const lineMesh = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, vertexColors: true }));
    lineMesh.frustumCulled = false;
    this.stripLineGeometry = lines;
    const dots = new THREE.BufferGeometry();
    dots.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STRIP_LINK_SLOTS * STRIP_DOTS * 3), 3));
    dots.setAttribute('size', new THREE.BufferAttribute(new Float32Array(STRIP_LINK_SLOTS * STRIP_DOTS), 1));
    dots.setAttribute('color', new THREE.BufferAttribute(new Float32Array(STRIP_LINK_SLOTS * STRIP_DOTS * 3), 3));
    const dotPoints = new THREE.Points(dots, new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX }));
    dotPoints.frustumCulled = false;
    this.stripDotGeometry = dots;
    this.scene.add(lineMesh, dotPoints);
  }

  private buildScanLines() {
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SCAN_SLOTS * SCAN_STEPS * 6), 3));
    lines.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SCAN_SLOTS * SCAN_STEPS * 6), 3));
    const lineMesh = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, vertexColors: true }));
    lineMesh.frustumCulled = false;
    const dots = new THREE.BufferGeometry();
    dots.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SCAN_SLOTS * 3), 3));
    dots.setAttribute('size', new THREE.BufferAttribute(new Float32Array(SCAN_SLOTS), 1));
    dots.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SCAN_SLOTS * 3), 3));
    const dotPoints = new THREE.Points(dots, new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX }));
    dotPoints.frustumCulled = false;
    this.scanLineGeometry = lines;
    this.scanDotGeometry = dots;
    this.scene.add(lineMesh, dotPoints);
  }

  /**
   * Every moment each strip reaches out from where it is to a memory under it: a thin line grows
   * to it, a small dot runs along, the memory glints, and the line fades — the strips searching.
   */
  private updateScanLines(now: number) {
    const amount = this.uniforms.hollowAmount.value;
    if (amount > 0.05 && now >= this.nextScanLine) {
      this.nextScanLine = now + SCAN_EVERY;
      this.arcs.updateMatrixWorld(true);
      for (const kind of ['memory', 'delete'] as const) {
        const strip = kind === 'memory' ? this.arcUprightSpin : this.arcFlatSpin;
        const from = strip.localToWorld(this.stripPlace[kind](Math.random() * 1.8 - 0.9, (Math.random() - 0.5) * 0.6, 0));
        const direction = from.clone().normalize();
        let best = -1; let tries = 0;
        while (best < 0 && tries < 60) {
          tries += 1;
          const index = Math.floor(Math.random() * this.layout.memories.length);
          const memory = this.layout.memories[index];
          if (memory.birth > this.uniforms.growth.value || memory.birth >= 98) continue;
          if (memory.position.clone().normalize().dot(direction) > 0.9) best = index;
        }
        if (best < 0) continue;
        if (this.scans.length >= SCAN_SLOTS) this.scans.shift();
        this.scans.push({ from, kind, start: now, to: best });
      }
      // The memory strip working out where a waiting memory belongs: a line from it on the strip to
      // a memory of the group it will most likely go to (11-23: its work should be seen too).
      if (this.pending.length && Math.random() < 0.45) {
        const item = this.pending[Math.floor(Math.random() * this.pending.length)];
        const galaxy = this.layout.galaxies.find((entry) => entry.name === item.category);
        const cluster = galaxy?.clusterIds.map((id) => this.layout.clusters.get(id)!).find((entry) => entry.name === item.topic);
        const members = cluster ? this.layout.memories.map((memory, index) => ({ index, memory })).filter(({ memory }) => memory.clusterId === cluster.id && memory.birth <= this.uniforms.growth.value) : [];
        if (members.length) {
          if (this.scans.length >= SCAN_SLOTS) this.scans.shift();
          const from = this.arcUprightSpin.localToWorld(this.stripPlace.memory(item.along, item.across, 0.55));
          this.scans.push({ from, kind: 'memory', start: now, to: members[Math.floor(Math.random() * members.length)].index });
        }
      }
    }
    const linePosition = this.scanLineGeometry.getAttribute('position') as THREE.BufferAttribute;
    const lineColor = this.scanLineGeometry.getAttribute('color') as THREE.BufferAttribute;
    const dotPosition = this.scanDotGeometry.getAttribute('position') as THREE.BufferAttribute;
    const dotSize = this.scanDotGeometry.getAttribute('size') as THREE.BufferAttribute;
    const dotColor = this.scanDotGeometry.getAttribute('color') as THREE.BufferAttribute;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.85, 0.66);
    const scale = this.viewScale();
    const a = new THREE.Vector3(); const b = new THREE.Vector3();
    for (let slot = 0; slot < SCAN_SLOTS; slot += 1) {
      const scan = this.scans[slot];
      const t = scan ? (now - scan.start) / SCAN_LIFE : 2;
      const to = scan ? this.layout.memories[scan.to].position : a;
      const curve = scan ? new THREE.QuadraticBezierCurve3(scan.from, scan.from.clone().add(to).multiplyScalar(0.5).multiplyScalar(1.06), to) : null;
      // Grows out to the memory in the first part of its life, then fades.
      const reach = Math.min(1, t / 0.45);
      const fade = !scan || t > 1 ? 0 : Math.min(1, t / 0.1) * Math.min(1, (1 - t) / 0.4);
      const alpha = fade * 0.42 * this.look.brightness * amount * (scan ? this.stripShown[scan.kind] : 0);
      for (let k = 0; k < SCAN_STEPS; k += 1) {
        const v = (slot * SCAN_STEPS + k) * 2;
        const u0 = (k / SCAN_STEPS) * reach; const u1 = ((k + 1) / SCAN_STEPS) * reach;
        if (curve) { curve.getPoint(u0, a); curve.getPoint(u1, b); } else { a.set(0, 0, 0); b.set(0, 0, 0); }
        linePosition.setXYZ(v, a.x, a.y, a.z); linePosition.setXYZ(v + 1, b.x, b.y, b.z);
        const along = alpha * (0.35 + 0.65 * (k / SCAN_STEPS));
        lineColor.setXYZ(v, tint.r * along, tint.g * along, tint.b * along);
        lineColor.setXYZ(v + 1, tint.r * along, tint.g * along, tint.b * along);
      }
      if (curve && t < 0.97) {
        // Out to the memory, then (after it glints) a dot flies back from it to the strip.
        const back = t >= 0.5;
        curve.getPoint(back ? 1 - Math.min(1, (t - 0.5) / 0.45) : Math.min(1, t / 0.45), a);
        dotPosition.setXYZ(slot, a.x, a.y, a.z);
        dotSize.setX(slot, (back ? 0.42 : 0.35) * scale);
        const glow = 1.8 * alpha / Math.max(0.01, 0.42 * this.look.brightness);
        dotColor.setXYZ(slot, tint.r * glow, tint.g * glow, tint.b * glow);
      } else dotSize.setX(slot, 0);
      if (scan && t >= 0.45 && t < 0.5) this.activation[scan.to] = Math.max(this.activation[scan.to], 0.5);
    }
    for (let i = this.scans.length - 1; i >= 0; i -= 1) if ((now - this.scans[i].start) / SCAN_LIFE > 1) this.scans.splice(i, 1);
    linePosition.needsUpdate = true; lineColor.needsUpdate = true;
    dotPosition.needsUpdate = true; dotSize.needsUpdate = true; dotColor.needsUpdate = true;
  }

  /** Points on the strips: memories waiting on the memory strip, memories held on the deletion strip. */
  private buildKeepingPoints() {
    const make = (slots: number) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(slots * 3), 3));
      geometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(slots), 1));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(slots * 3), 3));
      const points = new THREE.Points(geometry, new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX }));
      points.frustumCulled = false;
      return points;
    };
    this.pendingPoints = make(64);
    this.holdingPoints = make(32);
    this.arcUprightSpin.add(this.pendingPoints);
    this.arcFlatSpin.add(this.holdingPoints);
  }

  private refreshKeepingPoints() {
    const fill = (points: THREE.Points, items: Array<{ along: number; across: number; size: number; color: [number, number, number] }>, place: (along: number, across: number, depth: number) => THREE.Vector3) => {
      const position = points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const size = points.geometry.getAttribute('size') as THREE.BufferAttribute;
      const color = points.geometry.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < size.count; i += 1) {
        const item = items[i];
        if (!item) { size.setX(i, 0); continue; }
        const point = place(item.along, item.across, 0.55);
        position.setXYZ(i, point.x, point.y, point.z);
        size.setX(i, item.size);
        color.setXYZ(i, ...item.color);
      }
      position.needsUpdate = true; size.needsUpdate = true; color.needsUpdate = true;
    };
    // Fixed spots per dot (golden-angle spread), so they do not jump when the counts change.
    const liveDots = (count: number, color: [number, number, number]) => Array.from({ length: count }, (_, i) => ({
      across: (((i * 0.618034) % 1) - 0.5) * 1.2, along: (((i * 0.381966 + 0.13) % 1) - 0.5) * 1.7, color, size: 2.6,
    }));
    fill(this.pendingPoints, liveDots(this.liveStrip.memory, [1.8, 1.35, 0.75]).concat(this.pending.map((item) => ({
      across: item.across, along: item.along,
      color: item.permanent === 'yes' ? [2.2, 2.0, 1.5] as [number, number, number] : [1.8, 1.35, 0.75] as [number, number, number],
      size: item.permanent === 'yes' ? 3.4 : 2.4,
    }))).concat(this.pendingExperiences.map((item) => ({ across: item.across, along: item.along, color: [1.5, 1.4, 2.1] as [number, number, number], size: 3 }))), this.stripPlace.memory);
    fill(this.holdingPoints, liveDots(this.liveStrip.delete, [1.8, 0.7, 0.45]).concat(this.holding.map((item) => ({ across: item.across, along: item.along, color: [1.8, 0.7, 0.45] as [number, number, number], size: 2.6 }))
      .concat(this.heldExperiences.map((item) => ({ across: item.across, along: item.along, color: [1.6, 1.2, 2.0] as [number, number, number], size: 3 })))), this.stripPlace.delete);
    this.options.onKeepingChange?.();
  }

  /** A new memory from a chat: onto the memory strip, its group and whether it is permanent worked out. */
  addPending(text: string, summary?: string) {
    const permanent = guessPermanent(text);
    const group = predictGroup(text, this.groups());
    this.pendingCount += 1;
    const item = {
      across: (Math.random() - 0.5) * 1.2, along: (Math.random() - 0.5) * 1.7, category: group.category, created: this.brainDay,
      id: `pending-${this.pendingCount}`, permanent, summary: (summary ?? text.replace(/[，。！？,.!?].*$/u, '')).slice(0, 14) || text.slice(0, 14), text, topic: group.topic,
    };
    this.pending.push(item);
    this.refreshKeepingPoints();
    return item;
  }

  /** Editing a waiting memory starts its two days again. */
  editPending(id: string, change: { text?: string; summary?: string; category?: string; topic?: string; permanent?: PermanentGuess }) {
    const item = this.pending.find((entry) => entry.id === id);
    if (!item) return null;
    Object.assign(item, Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined && value !== '')));
    item.created = this.brainDay;
    this.refreshKeepingPoints();
    return item;
  }

  deletePending(id: string) {
    const at = this.pending.findIndex((entry) => entry.id === id);
    if (at >= 0) this.pending.splice(at, 1);
    this.refreshKeepingPoints();
  }

  pendingDaysLeft(id: string) {
    const item = this.pending.find((entry) => entry.id === id);
    return item ? Math.max(0, PENDING_DAYS - (this.brainDay - item.created)) : 0;
  }

  /** Two days are up: the memory goes from the strip into its group (made if it does not exist). */
  private inject(item: (typeof this.pending)[number]) {
    const index = this.layout.memories.findIndex((memory) => memory.birth === 99 && memory.id.startsWith('spare-'));
    if (index < 0) return;
    let galaxy = this.layout.galaxies.find((entry) => entry.name === item.category);
    if (!galaxy) galaxy = this.addGalaxy(item.category);
    let cluster = galaxy.clusterIds.map((id) => this.layout.clusters.get(id)!).find((entry) => entry.name === item.topic);
    if (!cluster) { cluster = this.addCluster(galaxy, item.topic); this.createdClusters.add(cluster.id); }
    const memory = this.layout.memories[index];
    Object.assign(memory, { birth: -1, clusterId: cluster.id, galaxyId: galaxy.id, importance: 0.5, permanent: item.permanent === 'yes', summary: item.summary, text: item.text });
    memory.position.copy(this.settleMemory(memory, cluster, galaxy));
    this.memoryBirth[index] = -1;
    const geometry = this.memoryGeometry;
    (geometry.getAttribute('position') as THREE.BufferAttribute).setXYZ(index, memory.position.x, memory.position.y, memory.position.z);
    (geometry.getAttribute('birth') as THREE.BufferAttribute).setX(index, -1);
    memory.bornDay = this.brainDay; // just remembered: the biggest
    (geometry.getAttribute('shape') as THREE.BufferAttribute).setX(index, this.shapeOf(memory));
    (geometry.getAttribute('size') as THREE.BufferAttribute).setX(index, this.sizeOf(memory));
    const tint = new THREE.Color().setHSL((THEME_HUE[this.theme] + this.galaxyHueOffset(galaxy.hue) + 1) % 1, 0.95, 0.45);
    (geometry.getAttribute('color') as THREE.BufferAttribute).setXYZ(index, tint.r, tint.g, tint.b);
    for (const name of ['position', 'birth', 'shape', 'size', 'color']) geometry.getAttribute(name).needsUpdate = true;
    this.linkStrip('memory', index, () => { this.activation[index] = 2.4; });
    this.linkSimilar(index);
    this.refreshGalaxyCounts();
  }

  setPermanent(id: string, on: boolean) {
    const index = this.layout.memoryIndex.get(id);
    if (index === undefined) return;
    const memory = this.layout.memories[index];
    memory.permanent = on;
    const shape = this.memoryGeometry.getAttribute('shape') as THREE.BufferAttribute;
    const size = this.memoryGeometry.getAttribute('size') as THREE.BufferAttribute;
    shape.setX(index, this.shapeOf(memory));
    size.setX(index, this.sizeOf(memory));
    shape.needsUpdate = true; size.needsUpdate = true;
    for (const slot of this.notes) if (slot.index === index) { slot.index = -1; slot.object.visible = false; }
    this.activation[index] = 1.6;
  }

  /**
   * The guard: as the deletion strip turns it looks over the part of the brain under it (a faint
   * shimmer), and now and then takes out a memory that seems useless — never a permanent one,
   * nor one the user chose to keep — and holds it, waiting for the user.
   */
  private updateKeeping(now: number) {
    if (this.arcFlatSpin && !this.options.live) this.checkExperiences(now);
    if (now < this.nextScan || !this.arcFlatSpin) return;
    this.nextScan = now + 0.25;
    this.arcs.updateMatrixWorld(true);
    const direction = this.arcFlatSpin.localToWorld(this.stripPlace.delete(Math.random() * 1.8 - 0.9, 0, 0)).normalize();
    const under: number[] = [];
    this.layout.memories.forEach((memory, index) => {
      if (memory.birth > this.uniforms.growth.value || memory.birth >= 98) return;
      if (memory.position.clone().normalize().dot(direction) > 0.985) under.push(index);
    });
    for (const index of under.slice(0, 6)) this.activation[index] = Math.max(this.activation[index], 0.25);
    // Real memories: the guard only looks (shimmer), it never takes one out by itself yet.
    if (this.options.live || now < this.nextFind || this.holding.length >= 8) return;
    const found = under.find((index) => {
      const memory = this.layout.memories[index];
      if ((this.keptUntil.get(index) ?? -1) > this.brainDay || this.holding.some((item) => item.index === index)) return false;
      return looksUseless(memory, (this.related.get(memory.id) ?? []).length);
    });
    if (found === undefined) return;
    this.nextFind = now + 6 + Math.random() * 6;
    const memory = this.layout.memories[found];
    this.linkStrip('delete', found, () => {
      // Taken out of the brain, held on the strip; not deleted until the user says so.
      memory.birth = 98;
      this.memoryBirth[found] = 98;
      const birth = this.memoryGeometry.getAttribute('birth') as THREE.BufferAttribute;
      birth.setX(found, 98); birth.needsUpdate = true;
      for (const slot of this.notes) if (slot.index === found) { slot.index = -1; slot.object.visible = false; }
      this.holding.push({ across: (Math.random() - 0.5) * 1.2, along: (Math.random() - 0.5) * 1.7, index: found, reminders: 0, reportDay: this.brainDay });
      this.refreshKeepingPoints();
    });
  }

  /**
   * Real memories (12-02, user: wire the two strips in): the memory strip holds her newest
   * memories (still easy to change), the deletion strip the ones the 体检 flagged. Only counts
   * reach the scene; the page lists the memories when a strip is opened.
   */
  setStripCounts(counts: { memory: number; delete: number }) {
    this.liveStrip = { delete: Math.min(counts.delete, 32), memory: Math.min(counts.memory, 64) };
    this.stripLabels.forEach((label, index) => {
      const kind = index === 0 ? 'memory' : 'delete';
      label.element.textContent = `${kind === 'memory' ? '记忆' : '删除'}${counts[kind] ? ` · ${counts[kind]}` : ''}`;
    });
    this.refreshKeepingPoints();
  }

  /** Open a strip: it slows to a stop and stays lit; the page lists what is on it. Again or null closes. */
  openStrip(kind: 'memory' | 'delete' | null) {
    this.openedStrip = kind === this.openedStrip ? null : kind;
    this.options.onOpenStrip?.(this.openedStrip);
  }

  /** The user's word on a held memory: delete it, or keep it (it goes back, and is left alone a while). */
  decideHeld(index: number, decision: 'delete' | 'keep' | 'later') {
    const item = this.holding.find((entry) => entry.index === index);
    if (!item) return;
    const memory = this.layout.memories[index];
    if (decision === 'later') {
      item.reportDay = this.brainDay + REMIND_AFTER_DAYS;
      item.reminders += 1;
      this.refreshKeepingPoints();
      return;
    }
    this.holding.splice(this.holding.indexOf(item), 1);
    if (decision === 'delete') {
      this.deleteMemory(memory.id, true);
    } else {
      memory.birth = -1;
      this.memoryBirth[index] = -1;
      const birth = this.memoryGeometry.getAttribute('birth') as THREE.BufferAttribute;
      birth.setX(index, -1); birth.needsUpdate = true;
      this.keptUntil.set(index, this.brainDay + KEPT_DAYS);
      this.linkStrip('memory', index, () => { this.activation[index] = 2; });
    }
    this.refreshKeepingPoints();
  }

  /** Held memories the user should be asked about now (a reminder is due). */
  heldToAsk() {
    return this.holding.filter((item) => item.reportDay <= this.brainDay);
  }

  /** The point of a strip (in the world) nearest to a neuron, on its inner face. */
  private stripPointNear(kind: 'memory' | 'delete', target: THREE.Vector3) {
    const strip = kind === 'memory' ? this.arcUprightSpin : this.arcFlatSpin;
    this.arcs.updateMatrixWorld(true);
    let best = new THREE.Vector3(); let bestDistance = Infinity;
    for (let i = 0; i <= 36; i += 1) {
      const point = strip.localToWorld(this.stripPlace[kind](-0.9 + (1.8 * i) / 36, 0, 0));
      const distance = point.distanceTo(target);
      if (distance < bestDistance) { bestDistance = distance; best = point; }
    }
    return best;
  }

  /**
   * A memory comes from the memory strip, or a deleted one goes to the deletion strip: a line
   * appears between the strip and the neuron and dots run along it, then it fades.
   */
  private linkStrip(kind: 'memory' | 'delete', index: number, onArrive?: () => void) {
    if (this.stripLinks.length >= STRIP_LINK_SLOTS) this.stripLinks.shift();
    const neuron = this.layout.memories[index].position;
    this.stripLinks.push({ arrived: false, duration: 2.2, from: this.stripPointNear(kind, neuron), index, kind, neuron: neuron.clone(), onArrive, start: this.clock.elapsedTime });
  }

  private updateStripLinks(now: number) {
    const linePosition = this.stripLineGeometry.getAttribute('position') as THREE.BufferAttribute;
    const lineColor = this.stripLineGeometry.getAttribute('color') as THREE.BufferAttribute;
    const dotPosition = this.stripDotGeometry.getAttribute('position') as THREE.BufferAttribute;
    const dotSize = this.stripDotGeometry.getAttribute('size') as THREE.BufferAttribute;
    const dotColor = this.stripDotGeometry.getAttribute('color') as THREE.BufferAttribute;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.85, 0.66);
    const scale = this.viewScale();
    const a = new THREE.Vector3(); const b = new THREE.Vector3();
    for (let slot = 0; slot < STRIP_LINK_SLOTS; slot += 1) {
      const link = this.stripLinks[slot];
      const t = link ? (now - link.start) / link.duration : 2;
      // A memory being written follows its neuron if it moves; the strip end stays where it was.
      if (link && link.kind === 'memory') link.neuron.copy(this.layout.memories[link.index].position);
      const curve = link ? new THREE.QuadraticBezierCurve3(link.from, link.from.clone().add(link.neuron).multiplyScalar(0.5).multiplyScalar(1.12), link.neuron) : null;
      // The line: fades in, stays while the dots run, fades out.
      const lineAlpha = !link || t > 1.35 ? 0 : Math.min(1, t / 0.15) * Math.min(1, (1.35 - t) / 0.35) * 1.3 * this.look.brightness;
      for (let k = 0; k < STRIP_LINK_STEPS; k += 1) {
        const v = (slot * STRIP_LINK_STEPS + k) * 2;
        if (curve) { curve.getPoint(k / STRIP_LINK_STEPS, a); curve.getPoint((k + 1) / STRIP_LINK_STEPS, b); } else { a.set(0, 0, 0); b.set(0, 0, 0); }
        linePosition.setXYZ(v, a.x, a.y, a.z); linePosition.setXYZ(v + 1, b.x, b.y, b.z);
        lineColor.setXYZ(v, tint.r * lineAlpha, tint.g * lineAlpha, tint.b * lineAlpha);
        lineColor.setXYZ(v + 1, tint.r * lineAlpha, tint.g * lineAlpha, tint.b * lineAlpha);
      }
      // Dots: strip -> neuron when remembering, neuron -> strip when deleting.
      for (let d = 0; d < STRIP_DOTS; d += 1) {
        const i = slot * STRIP_DOTS + d;
        const td = (t - 0.1 - d * 0.07) / 0.9;
        if (!curve || td < 0 || td > 1) { dotSize.setX(i, 0); continue; }
        curve.getPoint(link!.kind === 'memory' ? td : 1 - td, a);
        dotPosition.setXYZ(i, a.x, a.y, a.z);
        dotSize.setX(i, (d === 0 ? 1.0 : 0.7) * scale);
        const glow = 2.4 * Math.sin(Math.PI * td) + 0.5;
        dotColor.setXYZ(i, tint.r * glow, tint.g * glow, tint.b * glow);
      }
      if (link && !link.arrived && t >= 1.05) { link.arrived = true; link.onArrive?.(); }
    }
    for (let i = this.stripLinks.length - 1; i >= 0; i -= 1) if ((now - this.stripLinks[i].start) / this.stripLinks[i].duration > 1.4) this.stripLinks.splice(i, 1);
    linePosition.needsUpdate = true; lineColor.needsUpdate = true;
    dotPosition.needsUpdate = true; dotSize.needsUpdate = true; dotColor.needsUpdate = true;
  }

  private updateArcs(dt: number) {
    const amount = this.uniforms.hollowAmount.value;
    this.arcs.visible = amount > 0.02;
    if (!this.arcs.visible) return;
    // Placed with the view, like the ring: from any angle the composition stays as sketched.
    this.arcs.position.set(0, 0, 0);
    this.arcs.up.copy(this.camera.up);
    this.arcs.lookAt(this.camera.position);
    // Twice as fast while she thinks (11-23), easing in and out.
    this.arcBoost.value += (this.arcBoost.target - this.arcBoost.value) * Math.min(1, dt * 2);
    // An open strip (or the one under the pointer) eases to a stop and lights up.
    for (const kind of ['memory', 'delete'] as const) {
      const target = this.openedStrip === kind ? 1 : this.hovered?.kind === 'strip' && this.hovered.id === kind ? 0.6 : 0;
      this.stripFocus[kind] += (target - this.stripFocus[kind]) * Math.min(1, dt * 3);
    }
    this.arcSpin.a += dt * 3.3 * this.arcBoost.value * (1 - this.stripFocus.memory);
    this.arcSpin.b += dt * 2.4 * this.arcBoost.value * (1 - this.stripFocus.delete);
    // The memory strip turns like a standing wheel (over the top, under the bottom); the deletion strip round the waist.
    this.arcUprightSpin.rotation.z = -this.arcSpin.a;
    this.arcFlatSpin.rotation.y = this.arcSpin.b;
    // Their tracks drift so that, given time, they pass over the whole sphere: the wheel's plane
    // turns slowly about the vertical, the waist band slowly tilts up and down.
    this.arcSpin.drift += dt;
    this.arcUpright.rotation.y = this.arcSpin.drift * 0.21;
    this.arcFlat.rotation.x = 0.3 + Math.sin(this.arcSpin.drift * 0.16) * 1.05;
    this.arcFlat.rotation.z = Math.sin(this.arcSpin.drift * 0.11) * 0.45;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.9, 0.6).multiplyScalar(this.look.brightness * 1.4);
    this.arcs.updateMatrixWorld(true);
    const toViewer = this.camera.position.clone().normalize();
    for (const [strip, kind] of [[this.arcUprightSpin, 'memory'], [this.arcFlatSpin, 'delete']] as const) {
      // Over the face of the sphere (in front or behind) a strip dims to a third of its light,
      // still turning and at work, so it does not cover what you are looking at (11-23).
      // Judged by where its middle is seen: over the face of the sphere (in front or behind) it hides.
      const middle = strip.localToWorld(this.stripPlace[kind](0, 0, 0.5));
      const offAxis = middle.clone().sub(toViewer.clone().multiplyScalar(middle.dot(toViewer))).length() / BRAIN_RADIUS;
      const focus = this.stripFocus[kind];
      const shown = amount * Math.min(1, 0.32 + 0.68 * THREE.MathUtils.smoothstep(offAxis, 1.02, 1.26) + focus);
      this.stripShown[kind] = shown;
      const lit = tint.clone().multiplyScalar(1 + focus * 0.7);
      strip.traverse((child) => {
        const material = (child as THREE.Mesh).material as THREE.Material | undefined;
        if (material instanceof THREE.LineBasicMaterial) { material.color.copy(lit); material.opacity = shown; }
        else if (material instanceof THREE.ShaderMaterial && child.userData.slabPoints) { material.uniforms.tint.value.copy(lit); material.uniforms.opacity.value = shown; }
        else if (material instanceof THREE.MeshBasicMaterial && child.userData.backing) material.opacity = 0.5 * shown;
      });

      const label = this.stripLabels[kind === 'memory' ? 0 : 1];
      if (label) label.element.style.opacity = shown > 0.5 || focus > 0.3 ? '0.85' : '0';
    }
  }

  private updateHollowRing(now: number) {
    const amount = this.uniforms.hollowAmount.value;
    this.hollowRing.visible = amount > 0.02;
    if (!this.hollowRing.visible) return;
    // On the brain's centre, turned to face the camera (its +Z towards the viewer).
    this.hollowRing.position.set(0, 0, 0);
    this.hollowRing.up.copy(this.camera.up);
    this.hollowRing.lookAt(this.camera.position);
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.9, 0.6);
    for (const child of this.hollowRing.children) {
      child.rotation.z = now * (child.userData.spin ?? 0);
      const material = (child as THREE.LineSegments).material as THREE.LineBasicMaterial;
      if (material instanceof THREE.LineBasicMaterial) { material.color.copy(tint).multiplyScalar(this.look.brightness * 1.1); material.opacity = amount; }
    }
  }

  /** Ambient lights and the faint surfacing text. */
  private buildAmbient() {
    const geometry = new THREE.BufferGeometry();
    const count = RUNNERS * RUNNER_TRAIL;
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(count), 1));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const material = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.runnerGeometry = geometry;
    this.root.add(points);
    for (let i = 0; i < RUNNERS; i += 1) this.runners.push({ duration: 1, from: -1, start: -Math.random() * 3, to: -1 });
    for (let i = 0; i < GHOST_SLOTS; i += 1) {
      const element = document.createElement('div');
      element.className = 'brain-ghost';
      const object = new CSS2DObject(element);
      object.visible = false;
      this.root.add(object);
      this.ghosts.push({ index: -1, object, until: 0 });
    }
  }

  private buildSurfaceRunners() {
    const dots = new THREE.BufferGeometry();
    dots.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SURFACE_RUNNERS * 3), 3));
    dots.setAttribute('size', new THREE.BufferAttribute(new Float32Array(SURFACE_RUNNERS), 1));
    dots.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SURFACE_RUNNERS * 3), 3));
    const dotMaterial = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX });
    const dotPoints = new THREE.Points(dots, dotMaterial);
    dotPoints.frustumCulled = false;
    this.surfaceDots = dots;
    this.root.add(dotPoints);
    const segments = SURFACE_RUNNERS * (SURFACE_SAMPLES - 1) * 2;
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segments * 3), 3));
    lines.setAttribute('color', new THREE.BufferAttribute(new Float32Array(segments * 3), 3));
    const lineMesh = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, vertexColors: true }));
    lineMesh.frustumCulled = false;
    this.surfaceLines = lines;
    this.root.add(lineMesh);
    for (let i = 0; i < SURFACE_RUNNERS; i += 1) this.surfaceRunners.push({ arrived: true, duration: 1, points: [], start: -10, target: -1 });
  }

  /** An arc over the shell (lifting a little off it, like a solar loop), then a dive to a memory. */
  private surfacePath() {
    const visible = this.layout.memories.map((memory, index) => ({ index, memory })).filter(({ memory }) => memory.birth <= this.uniforms.growth.value);
    if (!visible.length) return null;
    const { index, memory } = visible[Math.floor(Math.random() * visible.length)];
    const galaxy = this.layout.galaxies.find((item) => item.id === memory.galaxyId)!;
    const cluster = this.layout.clusters.get(memory.clusterId)!;
    const endDirection = galaxy.center.clone().normalize();
    let startDirection = new THREE.Vector3();
    do startDirection.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    while (startDirection.angleTo(endDirection) < 0.6);
    const turn = new THREE.Quaternion().setFromUnitVectors(startDirection, endDirection);
    const step = new THREE.Quaternion();
    const lift = 0.06 + Math.random() * 0.1;
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i += 1) {
      const u = i / 40;
      step.identity().slerp(turn, u);
      points.push(startDirection.clone().applyQuaternion(step).multiplyScalar(BRAIN_RADIUS * (1.04 + lift * Math.sin(Math.PI * u))));
    }
    const dive = new THREE.CatmullRomCurve3([points[points.length - 1].clone(), galaxy.center.clone().lerp(points[points.length - 1], 0.4), cluster.center.clone(), memory.position.clone()], false, 'centripetal');
    for (let i = 1; i <= 20; i += 1) points.push(dive.getPoint(i / 20));
    return { points: new THREE.CatmullRomCurve3(points, false, 'centripetal').getSpacedPoints(SURFACE_SAMPLES - 1), target: index };
  }

  private updateSurfaceRunners(now: number, scale: number) {
    const dotPosition = this.surfaceDots.getAttribute('position') as THREE.BufferAttribute;
    const dotSize = this.surfaceDots.getAttribute('size') as THREE.BufferAttribute;
    const dotColor = this.surfaceDots.getAttribute('color') as THREE.BufferAttribute;
    const linePosition = this.surfaceLines.getAttribute('position') as THREE.BufferAttribute;
    const lineColor = this.surfaceLines.getAttribute('color') as THREE.BufferAttribute;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.85, 0.66);
    // Strongest when looking at the whole brain; faint once inside a galaxy or cluster.
    const gain = this.look.brightness * (1 - this.uniforms.focusFade.value * 0.75);
    const point = new THREE.Vector3();
    let moved = false;
    this.surfaceRunners.forEach((runner, r) => {
      let t = (now - runner.start) / runner.duration;
      if (t > 1.4 || !runner.points.length) {
        const path = this.surfacePath();
        if (!path) return;
        runner.points = path.points;
        runner.target = path.target;
        runner.arrived = false;
        runner.start = now + Math.random() * 2.5;
        runner.duration = 4.5 + Math.random() * 3;
        t = (now - runner.start) / runner.duration;
        for (let j = 0; j < SURFACE_SAMPLES - 1; j += 1) {
          const a = runner.points[j]; const b = runner.points[j + 1];
          const v = (r * (SURFACE_SAMPLES - 1) + j) * 2;
          linePosition.setXYZ(v, a.x, a.y, a.z);
          linePosition.setXYZ(v + 1, b.x, b.y, b.z);
        }
        moved = true;
      }
      if (!runner.arrived && t >= 1) {
        runner.arrived = true;
        this.activation[runner.target] = Math.max(this.activation[runner.target], 0.4);
      }
      const head = Math.min(1, Math.max(0, t));
      const afterglow = t > 1 ? Math.max(0, 1 - (t - 1) / 0.4) : 1;
      // The dot: one light, no train.
      if (t >= 0 && t <= 1) {
        const at = head * (SURFACE_SAMPLES - 1);
        const j = Math.min(SURFACE_SAMPLES - 2, Math.floor(at));
        point.lerpVectors(runner.points[j], runner.points[j + 1], at - j);
        dotPosition.setXYZ(r, point.x, point.y, point.z);
        dotSize.setX(r, 0.27 * scale * (1 - this.hollowHide(point)));
        const glow = Math.min(1, Math.sin(Math.PI * Math.min(1, t * 1.05)) * 1.4 + 0.25);
        dotColor.setXYZ(r, tint.r * 1.6 * gain * glow, tint.g * 1.6 * gain * glow, tint.b * 1.6 * gain * glow);
      } else dotSize.setX(r, 0);
      // The route: only the part behind the dot, fading with distance behind it.
      for (let j = 0; j < SURFACE_SAMPLES - 1; j += 1) {
        const behind = t < 0 ? -1 : head - j / (SURFACE_SAMPLES - 1);
        const alpha = behind < 0 ? 0 : Math.exp(-behind * 3.4) * 0.5 * afterglow * gain * (1 - this.hollowHide(runner.points[j]));
        const v = (r * (SURFACE_SAMPLES - 1) + j) * 2;
        lineColor.setXYZ(v, tint.r * alpha, tint.g * alpha, tint.b * alpha);
        lineColor.setXYZ(v + 1, tint.r * alpha, tint.g * alpha, tint.b * alpha);
      }
    });
    if (moved) linePosition.needsUpdate = true;
    lineColor.needsUpdate = true;
    dotPosition.needsUpdate = true; dotSize.needsUpdate = true; dotColor.needsUpdate = true;
  }

  /** Memories in the part of the brain you are looking at (all of it, one galaxy, or one cluster). */
  private inFocus(index: number) {
    const memory = this.layout.memories[index];
    if (memory.birth > this.uniforms.growth.value) return false;
    const last = this.path[this.path.length - 1];
    return this.inLevel(memory, last);
  }

  private randomFocusMemory() {
    for (let tries = 0; tries < 40; tries += 1) {
      const index = Math.floor(Math.random() * this.layout.memories.length);
      if (this.inFocus(index)) return index;
    }
    return -1;
  }

  private neighbourOf(index: number) {
    const links = this.related.get(this.layout.memories[index].id) ?? [];
    const options = links.map((link) => this.layout.memoryIndex.get(link.id) ?? -1).filter((other) => other >= 0 && this.layout.memories[other].birth <= this.uniforms.growth.value);
    if (!options.length) return -1;
    // Mostly stay where you are looking; now and then jump along a link that leaves it.
    const inside = options.filter((other) => this.inFocus(other));
    const pool = inside.length && Math.random() < 0.9 ? inside : options;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private updateAmbient(now: number) {
    const position = this.runnerGeometry.getAttribute('position') as THREE.BufferAttribute;
    const size = this.runnerGeometry.getAttribute('size') as THREE.BufferAttribute;
    const color = this.runnerGeometry.getAttribute('color') as THREE.BufferAttribute;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.9, 0.62);
    const gain = this.uniforms.levelGain.value;
    // Same size on screen whether near or far (11-23: from the whole brain they could not be seen).
    const scale = this.viewScale();
    this.updateSurfaceRunners(now, scale);
    // From the whole brain the surface lights carry the life; the hops between memories show once inside.
    const insideLevel = ['galaxy', 'cluster', 'sub'].includes(this.path[this.path.length - 1].kind);
    const focusCenter = this.uniforms.focusCenter.value;
    const focusRadius = this.uniforms.focusRadius.value * 1.7;
    const point = new THREE.Vector3();
    this.runners.forEach((runner, r) => {
      let t = (now - runner.start) / runner.duration;
      if (runner.from < 0 || t >= 1) {
        if (runner.to >= 0 && t >= 1) {
          // Arrived: the memory twinkles, and the light goes on to a linked one.
          this.activation[runner.to] = Math.max(this.activation[runner.to], 0.22);
          runner.from = runner.to;
        } else runner.from = this.randomFocusMemory();
        runner.to = runner.from >= 0 ? this.neighbourOf(runner.from) : -1;
        if (runner.from >= 0 && (runner.to < 0 || Math.random() < 0.08)) {
          runner.from = this.randomFocusMemory();
          runner.to = runner.from >= 0 ? this.neighbourOf(runner.from) : -1;
        }
        const distance = runner.from >= 0 && runner.to >= 0 ? this.layout.memories[runner.from].position.distanceTo(this.layout.memories[runner.to].position) : 1;
        runner.start = now + Math.random() * 0.4;
        runner.duration = 0.9 + distance * 0.35 + Math.random() * 1.2;
        t = 0;
      }
      for (let k = 0; k < RUNNER_TRAIL; k += 1) {
        const i = r * RUNNER_TRAIL + k;
        const tk = t - k * 0.05;
        if (!insideLevel || runner.from < 0 || runner.to < 0 || tk < 0 || tk > 1) { size.setX(i, 0); continue; }
        const eased = tk * tk * (3 - 2 * tk);
        point.lerpVectors(this.layout.memories[runner.from].position, this.layout.memories[runner.to].position, eased);
        position.setXYZ(i, point.x, point.y, point.z);
        const away = point.distanceTo(focusCenter) > focusRadius && this.uniforms.focusFade.value > 0.5 ? 0.15 : 1;
        const fade = (1 - k / RUNNER_TRAIL) * Math.sin(Math.PI * Math.min(1, tk * 1.15)) * away;
        size.setX(i, (k === 0 ? 0.75 : 0.5) * scale * Math.max(0.15, fade));
        color.setXYZ(i, tint.r * fade * 1.4 * gain, tint.g * fade * 1.4 * gain, tint.b * fade * 1.4 * gain);
      }
    });
    position.needsUpdate = true; size.needsUpdate = true; color.needsUpdate = true;

    // Faint text surfacing now and then: see-through and never in the way of the mouse.
    for (const ghost of this.ghosts) {
      if (ghost.index >= 0 && now > ghost.until) { ghost.index = -1; ghost.object.visible = false; }
    }
    if (now < this.nextGhost || this.tween) return;
    this.nextGhost = now + 1.6 + Math.random() * 1.6;
    const free = this.ghosts.find((ghost) => ghost.index < 0);
    if (!free) return;
    const projected = new THREE.Vector3();
    for (let tries = 0; tries < 30; tries += 1) {
      const index = this.randomFocusMemory();
      if (index < 0) return;
      if (this.ghosts.some((ghost) => ghost.index === index) || this.selected === this.layout.memories[index]) continue;
      projected.copy(this.layout.memories[index].position).project(this.camera);
      if (projected.z > 1 || Math.abs(projected.x) > 0.75 || Math.abs(projected.y) > 0.7) continue;
      if (this.uniforms.hollowAmount.value > 0.5 && this.insideHollow(this.layout.memories[index].position)) continue;
      const memory = this.layout.memories[index];
      free.index = index;
      free.until = now + 4.6;
      free.object.position.copy(memory.position);
      const element = free.object.element;
      element.textContent = memory.text;
      // Restart the fade-in / fade-out animation.
      element.classList.remove('brain-ghost-show');
      void element.offsetWidth;
      element.classList.add('brain-ghost-show');
      free.object.visible = true;
      this.activation[index] = Math.max(this.activation[index], 0.6);
      return;
    }
  }

  private buildSignals() {
    const geometry = new THREE.BufferGeometry();
    const count = SIGNAL_SLOTS * TRAIL;
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(count), 1));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const material = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: SIGNAL_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio }, vertexShader: SIGNAL_VERTEX });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.signalGeometry = geometry;
    this.root.add(points);
  }

  private buildBeacons() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BEACON_SLOTS * 3), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(BEACON_SLOTS * 3), 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(BEACON_SLOTS), 1));
    geometry.setAttribute('phase', new THREE.BufferAttribute(Float32Array.from({ length: BEACON_SLOTS }, (_, i) => (i * 0.618) % 1), 1));
    geometry.setAttribute('on', new THREE.BufferAttribute(new Float32Array(BEACON_SLOTS), 1));
    geometry.setAttribute('hover', new THREE.BufferAttribute(new Float32Array(BEACON_SLOTS), 1));
    const material = new THREE.ShaderMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fragmentShader: BEACON_FRAGMENT, transparent: true, uniforms: { pixelRatio: this.uniforms.pixelRatio, time: this.uniforms.time }, vertexShader: BEACON_VERTEX });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.beaconGeometry = geometry;
    this.root.add(points);
  }

  /** The groups you can click at this level, each with a twinkling star. */
  private clickableGroups() {
    const last = this.path[this.path.length - 1];
    if (last.kind === 'brain' || last.kind === 'core') {
      return this.layout.galaxies.map((galaxy) => ({ center: galaxy.center, id: galaxy.id, kind: 'galaxy' as const, hue: galaxy.hue }));
    }
    const galaxyId = this.path[1].id;
    const hue = this.layout.galaxies.find((galaxy) => galaxy.id === galaxyId)?.hue ?? 0.1;
    // In a big topic (or one of its small balls): its small balls are what you click next.
    const clusterId = last.kind === 'sub' ? this.path[2].id : last.kind === 'cluster' ? last.id : null;
    if (clusterId && this.hasSubs(clusterId)) {
      return this.layout.clusters.get(clusterId)!.subIds
        .filter((id) => id !== last.id)
        .map((id) => this.layout.subs.get(id)!)
        .map((sub) => ({ center: sub.center, id: sub.id, kind: 'sub' as const, hue }));
    }
    return [...this.layout.clusters.values()]
      .filter((cluster) => cluster.galaxyId === galaxyId && cluster.id !== last.id && this.livingClusters().has(cluster.id))
      .map((cluster) => ({ center: cluster.center, id: cluster.id, kind: 'cluster' as const, hue }));
  }

  private livingCache = { at: -1, ids: new Set<string>() };
  /**
   * Topics that have at least one memory showing (at the growth slider), worked out at most twice
   * a second: checking every memory for every topic each frame cost 15 ms at 150,000 (11-25).
   */
  private livingClusters() {
    const now = this.clock.elapsedTime;
    if (now - this.livingCache.at > 0.5) {
      const ids = new Set<string>();
      const growth = this.uniforms.growth.value;
      for (const memory of this.layout.memories) if (memory.birth <= growth) ids.add(memory.clusterId);
      this.livingCache = { at: now, ids };
    }
    return this.livingCache.ids;
  }

  /** Stars on the clickable groups: on at this level, brighter under the pointer. */
  private updateBeacons(dt: number) {
    const last = this.path[this.path.length - 1];
    const groups = this.clickableGroups();
    const position = this.beaconGeometry.getAttribute('position') as THREE.BufferAttribute;
    const color = this.beaconGeometry.getAttribute('color') as THREE.BufferAttribute;
    const size = this.beaconGeometry.getAttribute('size') as THREE.BufferAttribute;
    const on = this.beaconGeometry.getAttribute('on') as THREE.BufferAttribute;
    const hover = this.beaconGeometry.getAttribute('hover') as THREE.BufferAttribute;
    const ease = Math.min(1, dt * 4);
    const tint = new THREE.Color();
    for (let slot = 0; slot < BEACON_SLOTS; slot += 1) {
      const group = groups[slot];
      if (group) {
        position.setXYZ(slot, group.center.x, group.center.y, group.center.z);
        tint.setHSL(THEME_HUE[this.theme] + this.galaxyHueOffset(group.hue), 0.7, 0.72).multiplyScalar(this.look.brightness * 1.3);
        color.setXYZ(slot, tint.r, tint.g, tint.b);
        size.setX(slot, group.kind === 'galaxy' ? 30 : group.kind === 'sub' ? (last.kind === 'sub' ? 14 : 20) : this.atLeaf() ? 18 : 24);
      }
      // On the whole brain, stars inside the opening (where only the core shows) stay off.
      let target = group && !this.tween ? 1 : 0;
      if (group && last.kind === 'brain' && this.hollowHide(group.center) > 0.3) target = 0;
      if (group && this.atLeaf()) target *= 0.6;
      const isHovered = Boolean(group && this.hovered && this.hovered.kind === group.kind && this.hovered.id === group.id);
      this.beaconOn[slot] += (target - this.beaconOn[slot]) * ease;
      this.beaconHover[slot] += ((isHovered ? 1 : 0) - this.beaconHover[slot]) * Math.min(1, dt * 8);
      on.setX(slot, this.beaconOn[slot]);
      hover.setX(slot, this.beaconHover[slot]);
    }
    position.needsUpdate = true; color.needsUpdate = true; size.needsUpdate = true; on.needsUpdate = true; hover.needsUpdate = true;
  }

  /** What is under the pointer: a group's star (within ~26 px) or, inside a topic, a memory. */
  private findHovered(x: number, y: number): { kind: 'core' | 'galaxy' | 'cluster' | 'sub' | 'memory' | 'experience' | 'strip'; id: string } | null {
    if (this.tween) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const projected = new THREE.Vector3();
    const toScreen = (point: THREE.Vector3) => {
      projected.copy(point).project(this.camera);
      if (projected.z > 1) return Infinity;
      return Math.hypot(rect.left + (projected.x + 1) * rect.width / 2 - x, rect.top + (1 - projected.y) * rect.height / 2 - y);
    };
    const last = this.path[this.path.length - 1];
    // Experience orbs can be picked on the whole brain too (11-25, user), before the strips and the core.
    if (last.kind === 'brain' && this.crystals.some((crystal) => crystal.mesh.visible)) {
      let bestCrystal: Crystal | null = null; let bestDistance = 16;
      for (const crystal of this.crystals) {
        const distance = toScreen(crystal.position);
        if (distance < bestDistance) { bestCrystal = crystal; bestDistance = distance; }
      }
      if (bestCrystal) return { id: bestCrystal.experience.id, kind: 'experience' };
    }
    // On the whole brain the two strips can be clicked (11-24, user): see what is on them.
    if (last.kind === 'brain' && this.arcs.visible) {
      this.arcs.updateMatrixWorld(true);
      let bestStrip: 'memory' | 'delete' | null = null; let bestDistance = 16;
      for (const kind of ['memory', 'delete'] as const) {
        const strip = kind === 'memory' ? this.arcUprightSpin : this.arcFlatSpin;
        // Dense enough that neighbouring samples are only a few pixels apart on screen.
        for (let along = -0.96; along <= 0.96; along += 0.02) {
          for (const across of [-0.35, 0, 0.35]) {
            const distance = toScreen(strip.localToWorld(this.stripPlace[kind](along, across, 0.5)));
            if (distance < bestDistance) { bestStrip = kind; bestDistance = distance; }
          }
        }
      }
      if (bestStrip) return { id: bestStrip, kind: 'strip' };
    }
    // In the core's view the experience crystals around the core can be picked.
    if (last.kind === 'core') {
      let bestCrystal: Crystal | null = null; let bestDistance = 24;
      for (const crystal of this.crystals) {
        const distance = toScreen(crystal.position);
        if (distance < bestDistance) { bestCrystal = crystal; bestDistance = distance; }
      }
      if (bestCrystal) return { id: bestCrystal.experience.id, kind: 'experience' };
    }
    // Inside a category (or a big topic) pointing at any of its neurons means the group it is in.
    if (last.kind === 'galaxy' || (last.kind === 'cluster' && this.hasSubs(last.id))) {
      let best = -1; let bestDistance = 9;
      this.layout.memories.forEach((memory, index) => {
        if (!this.inLevel(memory, last) || memory.birth > this.uniforms.growth.value) return;
        const distance = toScreen(memory.position);
        if (distance < bestDistance) { best = index; bestDistance = distance; }
      });
      if (best >= 0) {
        const memory = this.layout.memories[best];
        if (last.kind === 'galaxy') return { id: memory.clusterId, kind: 'cluster' };
        if (memory.subId) return { id: memory.subId, kind: 'sub' };
      }
    }
    if (this.atLeaf()) {
      let best = -1; let bestDistance = 14;
      this.layout.memories.forEach((memory, index) => {
        if (!this.inLevel(memory, last) || memory.birth > this.uniforms.growth.value) return;
        const distance = toScreen(memory.position);
        if (distance < bestDistance) { best = index; bestDistance = distance; }
      });
      if (best >= 0) return { id: this.layout.memories[best].id, kind: 'memory' };
    }
    let found: { kind: 'galaxy' | 'cluster' | 'sub'; id: string } | null = null; let bestDistance = 26;
    for (const group of this.clickableGroups()) {
      if (last.kind === 'brain' && this.hollowHide(group.center) > 0.3) continue;
      const distance = toScreen(group.center);
      if (distance < bestDistance) { found = { id: group.id, kind: group.kind }; bestDistance = distance; }
    }
    // On the whole brain the core can be clicked too: it takes you to the core's view (11-23).
    if (!found && last.kind === 'brain') {
      projected.set(0, 0, 0).project(this.camera);
      const cx = rect.left + (projected.x + 1) * rect.width / 2; const cy = rect.top + (1 - projected.y) * rect.height / 2;
      const ex = new THREE.Vector3().addScaledVector(this.camera.up, 6).project(this.camera);
      const coreRadius = Math.hypot((ex.x - projected.x) * rect.width / 2, (ex.y - projected.y) * rect.height / 2);
      if (Math.hypot(cx - x, cy - y) < Math.max(28, coreRadius)) return { id: 'core', kind: 'core' };
    }
    return found;
  }

  private onPointerMove = (event: PointerEvent) => {
    this.pointerAt = { x: event.clientX, y: event.clientY };
  };

  /** Checked a few times a second, not on every mouse move. */
  private updateHover() {
    if (!this.pointerAt || this.dragging) return;
    const next = this.findHovered(this.pointerAt.x, this.pointerAt.y);
    if (next?.id !== this.hovered?.id) {
      this.hovered = next;
      this.renderer.domElement.style.cursor = next ? 'pointer' : '';
    }
    if (next?.kind === 'memory') {
      const index = this.layout.memoryIndex.get(next.id)!;
      this.activation[index] = Math.max(this.activation[index], 0.45);
    }
    // A group under the pointer: its scattered neurons light up, so you see which are its.
    if (next && (next.kind === 'galaxy' || next.kind === 'cluster' || next.kind === 'sub')) {
      const key = next.kind === 'galaxy' ? 'galaxyId' : next.kind === 'cluster' ? 'clusterId' : 'subId';
      this.layout.memories.forEach((memory, index) => {
        if (memory[key] === next.id) this.activation[index] = Math.max(this.activation[index], 0.3);
      });
    }
  }

  private buildLabels() {
    const counts = new Map<string, number>();
    for (const memory of this.layout.memories) counts.set(memory.galaxyId, (counts.get(memory.galaxyId) ?? 0) + 1);
    for (const galaxy of this.layout.galaxies) this.addGalaxyLabel(galaxy, counts.get(galaxy.id) ?? 0);
    for (const cluster of this.layout.clusters.values()) this.addClusterLabel(cluster);
    for (const sub of this.layout.subs.values()) this.addSubLabel(sub);
  }

  private addGalaxyLabel(galaxy: PlacedGalaxy, count: number) {
    const element = document.createElement('div');
    element.className = 'brain-label brain-label-galaxy';
    element.innerHTML = `<b></b><span></span>`;
    element.querySelector('b')!.textContent = galaxy.name;
    element.querySelector('span')!.textContent = String(count);
    const label = new CSS2DObject(element);
    label.position.copy(galaxy.center.clone().multiplyScalar(1.22));
    this.root.add(label);
    this.galaxyLabels.set(galaxy.id, label);
  }

  private addClusterLabel(cluster: PlacedCluster) {
    const element = document.createElement('div');
    element.className = 'brain-label brain-label-cluster';
    element.textContent = cluster.name;
    const label = new CSS2DObject(element);
    label.position.copy(cluster.center);
    label.visible = false;
    this.root.add(label);
    this.clusterLabels.set(cluster.id, label);
  }

  private addSubLabel(sub: PlacedSub) {
    const element = document.createElement('div');
    element.className = 'brain-label brain-label-cluster';
    element.textContent = sub.name;
    const label = new CSS2DObject(element);
    label.position.copy(sub.center);
    label.visible = false;
    this.root.add(label);
    this.subLabels.set(sub.id, label);
  }

  // ---------- the small-ball level (11-25) ----------

  /** Whether a topic is split into small balls (only big ones are). */
  private hasSubs(clusterId: string) {
    return (this.layout.clusters.get(clusterId)?.subIds.length ?? 0) > 0;
  }

  /** The level where single memories are picked: a small ball, or a topic without small balls. */
  private atLeaf() {
    const last = this.path[this.path.length - 1];
    return last.kind === 'sub' || (last.kind === 'cluster' && !this.hasSubs(last.id));
  }

  /** Whether a memory belongs to the part you are in. */
  private inLevel(memory: PlacedMemory, level = this.path[this.path.length - 1]) {
    if (level.kind === 'galaxy') return memory.galaxyId === level.id;
    if (level.kind === 'cluster') return memory.clusterId === level.id;
    if (level.kind === 'sub') return memory.subId === level.id;
    return true;
  }

  /** Into one small ball of a big topic: its memories lie on its surface, each can be clicked. */
  enterSub(id: string) {
    const sub = this.layout.subs.get(id);
    if (!sub) return;
    const cluster = this.layout.clusters.get(sub.clusterId)!;
    const galaxy = this.layout.galaxies.find((item) => item.id === sub.galaxyId)!;
    this.select(null);
    this.flyTo(sub.center, Math.max(sub.radius * 2.6, this.extent('sub', id) * 2.3));
    this.setPath([this.path[0], { id: galaxy.id, kind: 'galaxy', name: galaxy.name }, { id: cluster.id, kind: 'cluster', name: cluster.name }, { id, kind: 'sub', name: sub.name }]);
  }

  /**
   * Where a memory goes in a topic: on the topic's ball, or (big topic) on the small ball of the
   * same thing, else the last one ("其他" when there is one).
   */
  private placeInCluster(memory: PlacedMemory, cluster: PlacedCluster) {
    const subs = cluster.subIds.map((id) => this.layout.subs.get(id)!);
    const sub = subs.find((item) => item.name === memory.summary) ?? subs[subs.length - 1];
    memory.subId = sub?.id;
    const center = sub ? sub.center : cluster.center;
    const radius = sub ? sub.radius : cluster.radius;
    return pointOnShell(center, radius, Math.floor(Math.random() * 1000), 1000, Math.random);
  }

  private refreshGalaxyCounts() {
    const counts = new Map<string, number>();
    for (const memory of this.layout.memories) counts.set(memory.galaxyId, (counts.get(memory.galaxyId) ?? 0) + 1);
    for (const [id, label] of this.galaxyLabels) label.element.querySelector('span')!.textContent = String(counts.get(id) ?? 0);
  }

  // ---------- editing a memory (11-23) ----------

  /** Categories and their topics, for the editor. */
  groups() {
    return this.layout.galaxies.map((galaxy) => ({
      name: galaxy.name,
      topics: galaxy.clusterIds.map((id) => this.layout.clusters.get(id)!.name),
    }));
  }

  /** A new category gets its own place on the shell, as far as possible from the others. */
  private addGalaxy(name: string) {
    let best = new THREE.Vector3(0, 1, 0); let bestScore = -1;
    for (let i = 0; i < 400; i += 1) {
      const direction = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      const score = Math.min(...this.layout.galaxies.map((galaxy) => direction.angleTo(galaxy.center.clone().normalize())));
      if (score > bestScore) { bestScore = score; best = direction; }
    }
    this.newGroupCount += 1;
    const galaxy: PlacedGalaxy = { center: best.clone().multiplyScalar(BRAIN_RADIUS * 0.76), clusterIds: [], hue: 0.1, id: `newg${this.newGroupCount}`, name, normal: best.clone(), radius: 8 };
    this.layout.galaxies.push(galaxy);
    this.addGalaxyLabel(galaxy, 0);
    return galaxy;
  }

  /** A new topic gets a free spot in its category, away from the topics already there. */
  private addCluster(galaxy: PlacedGalaxy, name: string) {
    const helper = Math.abs(galaxy.normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(galaxy.normal, helper).normalize();
    const v = new THREE.Vector3().crossVectors(galaxy.normal, u).normalize();
    const others = galaxy.clusterIds.map((id) => this.layout.clusters.get(id)!.center);
    let best = galaxy.center.clone(); let bestScore = -1;
    for (let i = 0; i < 80; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const r = galaxy.radius * (others.length ? 0.4 + Math.random() * 0.8 : 0.15);
      const point = galaxy.center.clone().addScaledVector(u, Math.cos(angle) * r).addScaledVector(v, Math.sin(angle) * r).addScaledVector(galaxy.normal, (Math.random() - 0.5) * galaxy.radius * 0.8);
      const score = others.length ? Math.min(...others.map((other) => other.distanceTo(point))) : 1;
      if (score > bestScore) { bestScore = score; best = point; }
    }
    this.newGroupCount += 1;
    const cluster: PlacedCluster = { center: best, galaxyId: galaxy.id, id: `newc${this.newGroupCount}`, name, radius: 2.4, subIds: [] };
    this.layout.clusters.set(cluster.id, cluster);
    galaxy.clusterIds.push(cluster.id);
    this.addClusterLabel(cluster);
    return cluster;
  }

  /**
   * Saves an edit. A new category or topic name makes a new group; if the group changed, the
   * neuron flies there (its old fine links fade) and the camera follows.
   */
  updateMemory(id: string, change: { text: string; summary: string; category: string; topic: string }) {
    const index = this.layout.memoryIndex.get(id);
    if (index === undefined) return null;
    const memory = this.layout.memories[index];
    memory.text = change.text.trim() || memory.text;
    memory.summary = change.summary.trim() || memory.summary;
    const categoryName = change.category.trim() || this.layout.galaxies.find((galaxy) => galaxy.id === memory.galaxyId)!.name;
    const topicName = change.topic.trim() || this.layout.clusters.get(memory.clusterId)!.name;
    let galaxy = this.layout.galaxies.find((item) => item.name === categoryName);
    const newCategory = !galaxy;
    if (!galaxy) galaxy = this.addGalaxy(categoryName);
    let cluster = galaxy.clusterIds.map((clusterId) => this.layout.clusters.get(clusterId)!).find((item) => item.name === topicName);
    const newTopic = !cluster;
    if (!cluster) { cluster = this.addCluster(galaxy, topicName); this.createdClusters.add(cluster.id); }
    const moved = cluster.id !== memory.clusterId;
    if (moved) {
      const target = this.settleMemory(memory, cluster, galaxy);
      this.moves.push({ duration: 1.9, from: memory.position.clone(), index, start: this.clock.elapsedTime, to: target });
      memory.clusterId = cluster.id;
      memory.galaxyId = galaxy.id;
      // Its links were to its old group: they fade out.
      const alpha = this.fineLinkGeometry.getAttribute('alpha') as THREE.BufferAttribute;
      for (const segment of this.fineLinkSegments.get(index) ?? []) { alpha.setX(segment * 2, 0); alpha.setX(segment * 2 + 1, 0); this.removedFineLinks.add(segment); }
      alpha.needsUpdate = true;
      this.refreshGalaxyCounts();
      if (memory.subId) this.enterSub(memory.subId); else this.enterCluster(cluster.id);
      this.flyTo(target, Math.max(6, cluster.radius * 2.6), 1.9);
    }
    // Its tag shows the new summary.
    for (const slot of this.notes) if (slot.index === index) { slot.index = -1; slot.object.visible = false; }
    this.select(memory);
    this.activation[index] = 2;
    // The memory strip writes it.
    this.linkStrip('memory', index, () => { this.activation[index] = 2.2; });
    // Never alone: it links to the memories most like it (mostly in its group, a couple outside).
    const linked = this.linkSimilar(index);
    return { category: galaxy.name, linked, moved, newCategory, newTopic, topic: cluster.name };
  }

  // ---------- links that grow (11-23) ----------

  private pieces(index: number) {
    const memory = this.layout.memories[index];
    const text = `${memory.summary}${memory.text}${this.layout.clusters.get(memory.clusterId)?.name ?? ''}`.replace(/[\s，。！？、：,.!?:「」]/gu, '');
    const set = new Set<string>();
    for (let i = 0; i < text.length - 1; i += 1) set.add(text.slice(i, i + 2));
    return set;
  }

  private visibleIndex(index: number) {
    return this.layout.memories[index].birth <= this.uniforms.growth.value;
  }

  private linked(a: number, b: number) {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const segment = this.fineLinkByPair.get(key);
    if (segment !== undefined && (this.fineLinkGeometry.getAttribute('alpha') as THREE.BufferAttribute).getX(segment * 2) > 0) return true;
    return this.dynamicLinks.some((link) => (link.a === a && link.b === b) || (link.a === b && link.b === a));
  }

  private addRelated(a: number, b: number, strength: number) {
    const ida = this.layout.memories[a].id; const idb = this.layout.memories[b].id;
    this.related.set(ida, [...(this.related.get(ida) ?? []).filter((item) => item.id !== idb), { id: idb, strength }]);
    this.related.set(idb, [...(this.related.get(idb) ?? []).filter((item) => item.id !== ida), { id: ida, strength }]);
  }

  private dropRelated(a: number, b: number) {
    const ida = this.layout.memories[a].id; const idb = this.layout.memories[b].id;
    this.related.set(ida, (this.related.get(ida) ?? []).filter((item) => item.id !== idb));
    this.related.set(idb, (this.related.get(idb) ?? []).filter((item) => item.id !== ida));
  }

  private addDynamicLink(a: number, b: number, strength: number, source: 'similar' | 'together' | 'manual') {
    if (a === b || this.dynamicLinks.length >= DYNAMIC_LINK_SLOTS) return false;
    const existing = this.dynamicLinks.find((link) => (link.a === a && link.b === b) || (link.a === b && link.b === a));
    if (existing) { existing.strength = Math.min(1, Math.max(existing.strength, strength)); return false; }
    this.dynamicLinks.push({ a, b, born: this.clock.elapsedTime, source, strength });
    this.addRelated(a, b, strength);
    return true;
  }

  /** Links a memory to the 3 most similar in its group and 2 outside it. Returns how many are new. */
  linkSimilar(index: number) {
    const mine = this.pieces(index);
    const memory = this.layout.memories[index];
    const scored: Array<{ index: number; score: number; same: boolean }> = [];
    // 11-25 (150,000-memory trial): comparing with every memory froze the page; now the whole
    // same category is compared, plus a sample of about 600 from elsewhere for the cross links.
    const elsewhere = Math.min(1, 600 / Math.max(1, this.layout.memories.length));
    this.layout.memories.forEach((other, i) => {
      if (i === index || !this.visibleIndex(i)) return;
      if (other.galaxyId !== memory.galaxyId && Math.random() > elsewhere) return;
      // Shared two-character pieces, counted without building a set for every memory (fast at 150,000).
      const otherText = `${other.summary}${other.text}`;
      let score = 0;
      for (const piece of mine) if (otherText.includes(piece)) score += 1;
      const same = other.clusterId === memory.clusterId;
      if (same) score += 2;
      else if (other.galaxyId === memory.galaxyId) score += 0.5;
      if (score >= 2) scored.push({ index: i, same, score });
    });
    scored.sort((x, y) => y.score - x.score);
    const picks = [...scored.filter((item) => item.same).slice(0, 3), ...scored.filter((item) => !item.same).slice(0, 2)];
    let added = 0;
    for (const pick of picks) if (!this.linked(index, pick.index) && this.addDynamicLink(index, pick.index, 0.35 + Math.min(0.4, pick.score / 20), 'similar')) added += 1;
    return added;
  }

  /** Memories used in one thought: their links get stronger, or are made (fire together, wire together). */
  strengthenTogether(ids: string[]) {
    const indices = ids.map((id) => this.layout.memoryIndex.get(id)).filter((index): index is number => index !== undefined).slice(0, 8);
    const alpha = this.fineLinkGeometry.getAttribute('alpha') as THREE.BufferAttribute;
    let made = 0;
    for (let i = 0; i < indices.length; i += 1) {
      for (let j = i + 1; j < indices.length; j += 1) {
        const a = indices[i]; const b = indices[j];
        const segment = this.fineLinkByPair.get(a < b ? `${a}|${b}` : `${b}|${a}`);
        if (segment !== undefined && alpha.getX(segment * 2) > 0) {
          const value = Math.min(0.95, alpha.getX(segment * 2) + 0.15);
          alpha.setX(segment * 2, value); alpha.setX(segment * 2 + 1, value);
          this.fineLinkBaseAlpha[segment * 2] = value; this.fineLinkBaseAlpha[segment * 2 + 1] = value;
          continue;
        }
        const existing = this.dynamicLinks.find((link) => (link.a === a && link.b === b) || (link.a === b && link.b === a));
        if (existing) existing.strength = Math.min(1, existing.strength + 0.3);
        else if (this.addDynamicLink(a, b, 0.45, 'together')) made += 1;
      }
    }
    alpha.needsUpdate = true;
    return made;
  }

  addLink(idA: string, idB: string) {
    const a = this.layout.memoryIndex.get(idA); const b = this.layout.memoryIndex.get(idB);
    if (a === undefined || b === undefined || this.linked(a, b)) return false;
    return this.addDynamicLink(a, b, 0.7, 'manual');
  }

  removeLink(idA: string, idB: string) {
    const a = this.layout.memoryIndex.get(idA); const b = this.layout.memoryIndex.get(idB);
    if (a === undefined || b === undefined) return;
    const segment = this.fineLinkByPair.get(a < b ? `${a}|${b}` : `${b}|${a}`);
    if (segment !== undefined) {
      const alpha = this.fineLinkGeometry.getAttribute('alpha') as THREE.BufferAttribute;
      alpha.setX(segment * 2, 0); alpha.setX(segment * 2 + 1, 0); alpha.needsUpdate = true;
      this.removedFineLinks.add(segment);
    }
    for (let i = this.dynamicLinks.length - 1; i >= 0; i -= 1) {
      const link = this.dynamicLinks[i];
      if ((link.a === a && link.b === b) || (link.a === b && link.b === a)) this.dynamicLinks.splice(i, 1);
    }
    this.dropRelated(a, b);
  }

  private updateDynamicLinks(now: number) {
    const position = this.dynamicLinkGeometry.getAttribute('position') as THREE.BufferAttribute;
    const color = this.dynamicLinkGeometry.getAttribute('color') as THREE.BufferAttribute;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme], 0.8, 0.62);
    const gain = this.uniforms.levelGain.value;
    const end = new THREE.Vector3();
    this.dynamicLinks.forEach((link, i) => {
      const a = this.layout.memories[link.a].position; const b = this.layout.memories[link.b].position;
      // A new link grows out from the memory it was made for.
      const grow = Math.min(1, (now - link.born) / 0.9);
      end.lerpVectors(a, b, grow);
      position.setXYZ(i * 2, a.x, a.y, a.z);
      position.setXYZ(i * 2 + 1, end.x, end.y, end.z);
      const visible = this.visibleIndex(link.a) && this.visibleIndex(link.b) && this.atHome(link.a) && this.atHome(link.b) ? 1 : 0;
      const alpha = (0.18 + link.strength * 0.5) * gain * visible * (link.source === 'manual' ? 1.2 : 1) * (grow < 1 ? 1.6 : 1);
      color.setXYZ(i * 2, tint.r * alpha, tint.g * alpha, tint.b * alpha);
      color.setXYZ(i * 2 + 1, tint.r * alpha, tint.g * alpha, tint.b * alpha);
    });
    this.dynamicLinkGeometry.setDrawRange(0, this.dynamicLinks.length * 2);
    position.needsUpdate = true; color.needsUpdate = true;
  }

  get day() {
    return this.brainDay;
  }

  /** Fast-forward (trial page): new memories wait, reports come due, unused links fade. */
  /**
   * The size slider as it applies here: in full inside a group; on the whole brain and in the
   * core's view it is held back when there are very many neurons (11-25: at x5, 160,000 of them
   * merged into one glaring ring), about the old size at 150,000, the full x5 at 3,000.
   */
  private neuronSizeHere() {
    const kind = this.path[this.path.length - 1].kind;
    const chosen = this.neuronSizes[kind];
    if (kind !== 'brain') return chosen;
    const crowd = Math.min(1, Math.max(0.2, Math.sqrt(8000 / Math.max(1, this.layout.memories.length))));
    return Math.max(1, chosen * crowd);
  }

  /** How far the camera stands for the level you are in (as when flying into it). */
  private levelViewDistance() {
    const last = this.path[this.path.length - 1];
    if (last.kind === 'galaxy') {
      const galaxy = this.layout.galaxies.find((item) => item.id === last.id)!;
      return Math.max(galaxy.radius * 2.4, this.levelReach * 2.3);
    }
    if (last.kind === 'cluster') return Math.max(this.layout.clusters.get(last.id)!.radius * 2.3, this.levelReach * 2.3);
    if (last.kind === 'sub') return Math.max(this.layout.subs.get(last.id)!.radius * 2.6, this.levelReach * 2.3);
    // From the core the neurons are not at the camera's distance from its target (15) but out on
    // the brain's shell all round you (11-25, user: from the core they were all far too small).
    if (last.kind === 'core') return BRAIN_RADIUS * 0.78;
    return BRAIN_RADIUS * 3.1;
  }

  /** Every neuron's size again (after days pass). */
  private refreshSizes() {
    const size = this.memoryGeometry.getAttribute('size') as THREE.BufferAttribute;
    this.layout.memories.forEach((memory, index) => { if (memory.birth < 98) size.setX(index, this.sizeOf(memory)); });
    size.needsUpdate = true;
  }

  /** Days since it was remembered. */
  ageOf(memory: PlacedMemory) {
    return Math.max(0, this.brainDay - (memory.bornDay ?? this.brainDay));
  }

  /**
   * A neuron's size (11-25, user): 5.0 when just remembered, shrinking over half a month to 1.5,
   * then it stays 1.5; a permanent memory is 1.0 (its ring marks it).
   */
  private sizeOf(memory: PlacedMemory) {
    if (memory.permanent) return PERMANENT_SIZE;
    const age = this.ageOf(memory);
    return age >= SHRINK_DAYS ? SETTLED_SIZE : NEW_SIZE - (NEW_SIZE - SETTLED_SIZE) * (age / SHRINK_DAYS);
  }

  private shapeOf(memory: PlacedMemory) {
    return memory.permanent ? 2 : memory.importance > 0.55 ? 1 : 0;
  }

  advanceDays(days: number) {
    const before = this.brainDay;
    this.brainDay += days;
    this.refreshSizes();
    for (const item of [...this.pending]) {
      if (this.brainDay - item.created >= PENDING_DAYS) { this.pending.splice(this.pending.indexOf(item), 1); this.inject(item); }
    }
    for (const item of [...this.pendingExperiences]) {
      if (this.brainDay - item.created >= PENDING_DAYS) { this.pendingExperiences.splice(this.pendingExperiences.indexOf(item), 1); this.injectExperience(item); }
    }
    for (const experience of this.experienceList) experience.idleDays += days;
    for (const item of this.heldExperiences) {
      if (item.reportDay <= before && this.brainDay >= item.reportDay + 1) {
        if (item.reminders < MAX_REMINDERS) { item.reminders += 1; item.reportDay = this.brainDay + REMIND_AFTER_DAYS - 1; }
        else item.reportDay = Number.POSITIVE_INFINITY;
      }
    }
    // A report the user left unanswered for a day: asked again a few days later, at most twice;
    // after that it just stays in the deletion group (never deleted without a yes).
    for (const item of this.holding) {
      if (item.reportDay <= before && this.brainDay >= item.reportDay + 1) {
        if (item.reminders < MAX_REMINDERS) { item.reminders += 1; item.reportDay = this.brainDay + REMIND_AFTER_DAYS - 1; }
        else item.reportDay = Number.POSITIVE_INFINITY;
      }
    }
    this.refreshKeepingPoints();
    for (let i = this.dynamicLinks.length - 1; i >= 0; i -= 1) {
      const link = this.dynamicLinks[i];
      if (link.source === 'manual') continue;
      link.strength *= 0.82 ** days;
      if (link.strength < 0.1) { this.dropRelated(link.a, link.b); this.dynamicLinks.splice(i, 1); }
    }
  }

  /**
   * Deletes a memory; a group made after the start that is left empty disappears with it.
   * `quiet`: already carried to the deletion strip (decided from the deletion group).
   */
  deleteMemory(id: string, quiet = false) {
    const index = this.layout.memoryIndex.get(id);
    if (index === undefined) return;
    const memory = this.layout.memories[index];
    if (!quiet) this.linkStrip('delete', index);
    this.holding.splice(0, this.holding.length, ...this.holding.filter((item) => item.index !== index));
    for (const other of [...(this.related.get(id) ?? [])]) this.removeLink(id, other.id);
    const alpha = this.fineLinkGeometry.getAttribute('alpha') as THREE.BufferAttribute;
    for (const segment of this.fineLinkSegments.get(index) ?? []) { alpha.setX(segment * 2, 0); alpha.setX(segment * 2 + 1, 0); this.removedFineLinks.add(segment); }
    alpha.needsUpdate = true;
    memory.birth = 99;
    this.memoryBirth[index] = 99;
    const birth = this.memoryGeometry.getAttribute('birth') as THREE.BufferAttribute;
    birth.setX(index, 99); birth.needsUpdate = true;
    for (const slot of this.notes) if (slot.index === index) { slot.index = -1; slot.object.visible = false; }
    const clusterId = memory.clusterId;
    const left = this.layout.memories.some((other) => other.clusterId === clusterId && other.birth < 98);
    if (this.createdClusters.has(clusterId) && !left) {
      const cluster = this.layout.clusters.get(clusterId)!;
      const galaxy = this.layout.galaxies.find((item) => item.id === cluster.galaxyId)!;
      galaxy.clusterIds = galaxy.clusterIds.filter((item) => item !== clusterId);
      this.layout.clusters.delete(clusterId);
      const label = this.clusterLabels.get(clusterId);
      if (label) { this.root.remove(label); label.element.remove(); this.clusterLabels.delete(clusterId); }
      this.createdClusters.delete(clusterId);
      if (galaxy.id.startsWith('newg') && !galaxy.clusterIds.length) {
        this.layout.galaxies.splice(this.layout.galaxies.indexOf(galaxy), 1);
        const galaxyLabel = this.galaxyLabels.get(galaxy.id);
        if (galaxyLabel) { this.root.remove(galaxyLabel); galaxyLabel.element.remove(); this.galaxyLabels.delete(galaxy.id); }
      }
    }
    this.refreshGalaxyCounts();
    this.select(null);
    if (!quiet) this.goTo(0);
    this.options.onKeepingChange?.();
  }

  private updateMoves(now: number) {
    if (!this.moves.length) return;
    const position = this.memoryGeometry.getAttribute('position') as THREE.BufferAttribute;
    const remaining: typeof this.moves = [];
    // Only the changed part is sent to the graphics card (a category's memories sit together in the
    // list): sending all 160,000 neurons and 320,000 links every frame made the flight stutter.
    let low = Infinity; let high = -1; let lowSegment = Infinity; let highSegment = -1;
    for (const move of this.moves) {
      low = Math.min(low, move.index); high = Math.max(high, move.index);
      for (const segment of this.fineLinkSegments.get(move.index) ?? []) { lowSegment = Math.min(lowSegment, segment); highSegment = Math.max(highSegment, segment); }
      const t = Math.max(0, Math.min(1, (now - move.start) / move.duration));
      const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const memory = this.layout.memories[move.index];
      // An arc, lifted a little off the straight line (glowing, for a single memory being moved).
      // The lift direction is worked out once per flight: thousands fly at once (11-25).
      move.lift ??= move.from.clone().add(move.to).normalize().multiplyScalar(move.from.distanceTo(move.to) * (move.quiet ? 0.08 : 0.18));
      memory.position.lerpVectors(move.from, move.to, eased).addScaledVector(move.lift, Math.sin(Math.PI * eased));
      position.setXYZ(move.index, memory.position.x, memory.position.y, memory.position.z);
      if (!move.quiet) this.activation[move.index] = Math.max(this.activation[move.index], 1.4);
      if (this.selected === memory) this.memoryLabel.position.copy(memory.position);
      if (this.fineLinkSegments.has(move.index)) this.followLinks(move.index);
      if (t >= 1) { if (!move.quiet) this.activation[move.index] = 2.4; } else remaining.push(move);
    }
    this.moves = remaining;
    position.clearUpdateRanges();
    position.addUpdateRange(low * 3, (high - low + 1) * 3);
    position.needsUpdate = true;
    if (highSegment >= 0) {
      const linkPosition = this.fineLinkGeometry.getAttribute('position') as THREE.BufferAttribute;
      linkPosition.clearUpdateRanges();
      linkPosition.addUpdateRange(lowSegment * 6, (highSegment - lowSegment + 1) * 6);
      linkPosition.needsUpdate = true;
    }
  }

  /** Fine links of a memory follow it to where it is now. */
  private followLinks(index: number) {
    const linkPosition = this.fineLinkGeometry.getAttribute('position') as THREE.BufferAttribute;
    for (const segment of this.fineLinkSegments.get(index) ?? []) {
      const a = this.layout.memories[this.fineLinkEnds[segment * 2]].position;
      const b = this.layout.memories[this.fineLinkEnds[segment * 2 + 1]].position;
      linkPosition.setXYZ(segment * 2, a.x, a.y, a.z);
      linkPosition.setXYZ(segment * 2 + 1, b.x, b.y, b.z);
    }
  }

  // ---------- scattered and gathered (11-25, user) ----------
  // On the whole brain every neuron is scattered, all mixed, over the whole brain; the groups are
  // only their stars and names. Going into a category, its neurons fly back into their own shape
  // (topics as balls, big topics as small balls); the rest stay scattered.

  /** How deep a memory is in where you are: which of its places it should be at now. */
  private depthOf(memory: PlacedMemory, path = this.path): 'brain' | 'galaxy' | 'cluster' | 'sub' {
    const at = (kind: BrainLevel['kind']) => path.find((level) => level.kind === kind);
    const sub = at('sub'); const cluster = at('cluster'); const galaxy = at('galaxy');
    if (sub && memory.subId === sub.id) return 'sub';
    if (cluster && memory.clusterId === cluster.id) return 'cluster';
    if (galaxy && memory.galaxyId === galaxy.id) return 'galaxy';
    return 'brain';
  }

  /** A memory's place at a depth. */
  private placeAt(memory: PlacedMemory, depth: 'brain' | 'galaxy' | 'cluster' | 'sub') {
    // 11-25 (user): only the whole brain is scattered; inside a category everything keeps its own
    // shape (topics as balls, big topics as small balls).
    return depth === 'brain' ? memory.brainSpot : memory.home;
  }

  private targetOf(memory: PlacedMemory) {
    return this.placeAt(memory, this.depthOf(memory));
  }

  /** Whether a memory is at its own place now (its links show only then). */
  private atHome(index: number) {
    const memory = this.layout.memories[index];
    return this.targetOf(memory) === memory.home;
  }

  /**
   * Sends every memory to where it belongs for the level you are in (flying, a little out of step),
   * fades the ones that are not part of it, and shows links only between memories at home.
   */
  private placeForLevel(animate: boolean) {
    const now = this.clock.elapsedTime;
    const last = this.path[this.path.length - 1];
    const inside = last.kind === 'galaxy' || last.kind === 'cluster' || last.kind === 'sub';
    const away = this.memoryGeometry.getAttribute('away') as THREE.BufferAttribute;
    const position = this.memoryGeometry.getAttribute('position') as THREE.BufferAttribute;
    const moving = new Set<number>();
    const added: typeof this.moves = [];
    this.layout.memories.forEach((memory, index) => {
      if (memory.birth >= 98) return;
      away.setX(index, inside && !this.inLevel(memory, last) ? 1 : 0);
      const target = this.targetOf(memory);
      if (memory.position.distanceToSquared(target) < 1e-6) return;
      if (!animate) { memory.position.copy(target); position.setXYZ(index, target.x, target.y, target.z); return; }
      moving.add(index);
      added.push({ duration: 1.1 + Math.random() * 0.7, from: memory.position.clone(), index, quiet: true, start: now + Math.random() * 0.3, to: target.clone() });
    });
    this.moves = this.moves.filter((move) => !moving.has(move.index)).concat(added);
    away.needsUpdate = true;
    position.needsUpdate = true;
    const alpha = this.fineLinkGeometry.getAttribute('alpha') as THREE.BufferAttribute;
    const drawn: number[] = [];
    for (let segment = 0; segment < this.fineLinkBaseAlpha.length / 2; segment += 1) {
      const a = this.fineLinkEnds[segment * 2]; const b = this.fineLinkEnds[segment * 2 + 1];
      // A link the user removed (or of a moved / deleted memory) stays hidden.
      if (this.removedFineLinks.has(segment)) continue;
      const shown = this.atHome(a) && this.atHome(b) ? this.fineLinkBaseAlpha[segment * 2] : 0;
      alpha.setX(segment * 2, shown); alpha.setX(segment * 2 + 1, shown);
      if (shown > 0) drawn.push(segment * 2, segment * 2 + 1);
      if (!animate) this.followLinksOfSegment(segment);
    }
    alpha.needsUpdate = true;
    // Only the links that show are drawn at all (11-25, user: the core view stuttered). Hidden ones
    // were still drawn, invisibly — from the core view 320,000 of them crossed the whole screen.
    this.fineLinkGeometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(drawn), 1));
    if (!animate) (this.fineLinkGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private followLinksOfSegment(segment: number) {
    const linkPosition = this.fineLinkGeometry.getAttribute('position') as THREE.BufferAttribute;
    const a = this.layout.memories[this.fineLinkEnds[segment * 2]].position;
    const b = this.layout.memories[this.fineLinkEnds[segment * 2 + 1]].position;
    linkPosition.setXYZ(segment * 2, a.x, a.y, a.z);
    linkPosition.setXYZ(segment * 2 + 1, b.x, b.y, b.z);
  }

  /**
   * A new or moved memory's places: its own spot in the topic (or the small ball of the same
   * thing), mixed through its category, scattered over the brain, and (big topic) over the topic.
   */
  private settleMemory(memory: PlacedMemory, cluster: PlacedCluster, galaxy: PlacedGalaxy) {
    const random = () => Math.random();
    const direction = () => new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    memory.home = this.placeInCluster(memory, cluster);
    memory.galaxySpot = galaxySpotFor(galaxy, direction(), random);
    memory.brainSpot = brainSpotFor(direction(), random);
    memory.topicSpot = cluster.subIds.length ? pointOnShell(cluster.center, cluster.radius * 1.08, Math.floor(Math.random() * 1000), 1000, random) : undefined;
    return this.targetOf(memory);
  }

  /** Note cards: at the innermost level the memories in view show their words, like small notepads. */
  private buildNotes() {
    for (let i = 0; i < NOTE_SLOTS; i += 1) {
      const element = document.createElement('div');
      // A short tag beside the neuron: its summary (11-22, user: cards get messy when there are many).
      element.className = 'brain-tag';
      element.innerHTML = '<span class="brain-tag-text"></span>';
      const object = new CSS2DObject(element);
      object.visible = false;
      const slot = { index: -1, object };
      element.addEventListener('pointerdown', (event) => event.stopPropagation());
      element.addEventListener('click', (event) => {
        event.stopPropagation();
        if (slot.index < 0) return;
        const memory = this.layout.memories[slot.index];
        this.select(memory);
        this.activation[slot.index] = 1;
      });
      this.root.add(object);
      this.notes.push(slot);
    }
  }

  /** How long ago, from the made-up order (later: the memory's real date). */
  static ago(days: number) {
    days = Math.max(0, Math.round(days));
    return days === 0 ? '今天' : days < 30 ? `${days} 天前` : `${Math.round(days / 30)} 个月前`;
  }

  /** Memories linked to this one, strongest first (for the notepad). */
  relatedMemories(id: string) {
    return (this.related.get(id) ?? [])
      .sort((a, b) => b.strength - a.strength)
      .map((item) => this.layout.memories[this.layout.memoryIndex.get(item.id) ?? -1])
      .filter((memory, i, all): memory is PlacedMemory => Boolean(memory) && all.findIndex((other) => other?.id === memory?.id) === i)
      .slice(0, 6);
  }

  private updateNotes(now: number) {
    if (now - this.lastNoteUpdate < 0.15) return;
    this.lastNoteUpdate = now;
    const last = this.path[this.path.length - 1];
    const flags = this.memoryGeometry.getAttribute('noted') as THREE.BufferAttribute;
    const chosen: number[] = [];
    // Only once the flight in has finished, and only in the cluster you are in.
    if (this.atLeaf() && !this.tween) {
      const width = this.renderer.domElement.clientWidth; const height = this.renderer.domElement.clientHeight;
      const candidates: Array<{ index: number; distance: number; x: number; y: number }> = [];
      const projected = new THREE.Vector3();
      this.layout.memories.forEach((memory, index) => {
        if (!this.inLevel(memory, last) || memory.birth > this.uniforms.growth.value) return;
        projected.copy(memory.position).project(this.camera);
        if (projected.z > 1 || Math.abs(projected.x) > 0.92 || Math.abs(projected.y) > 0.88) return;
        candidates.push({ distance: memory.position.distanceTo(this.camera.position), index, x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 });
      });
      // Nearest first; skip one that would cover a card already placed.
      candidates.sort((a, b) => a.distance - b.distance);
      const placed: Array<{ x: number; y: number }> = [];
      for (const candidate of candidates) {
        if (chosen.length >= NOTE_SLOTS) break;
        if (placed.some((point) => Math.abs(point.x - candidate.x) < NOTE_GAP.x && Math.abs(point.y - candidate.y) < NOTE_GAP.y)) continue;
        placed.push(candidate);
        chosen.push(candidate.index);
      }
    }
    const keep = new Set(chosen);
    // Slots keep their memory while it stays chosen, so cards do not jump between memories.
    for (const slot of this.notes) if (slot.index >= 0 && !keep.has(slot.index)) { slot.index = -1; slot.object.visible = false; }
    for (const index of chosen) {
      if (this.notes.some((slot) => slot.index === index)) continue;
      const slot = this.notes.find((item) => item.index < 0);
      if (!slot) break;
      const memory = this.layout.memories[index];
      slot.index = index;
      slot.object.position.copy(memory.position);
      const element = slot.object.element;
      // Inside a small ball all memories are about the same thing: the card says when each was.
      const inSub = this.path[this.path.length - 1].kind === 'sub';
      element.querySelector('.brain-tag-text')!.textContent = inSub ? `${BrainScene.ago(this.ageOf(memory))} · ${memory.text.replace(/：.*$/u, '').slice(0, 8)}` : memory.summary || memory.text.slice(0, 10);
      element.classList.toggle('brain-tag-permanent', Boolean(memory.permanent));
      element.title = memory.text;
      element.classList.toggle('brain-tag-important', memory.importance > 0.6);
      slot.object.visible = true;
    }
    for (const slot of this.notes) {
      if (slot.index < 0) continue;
      const distance = this.layout.memories[slot.index].position.distanceTo(this.camera.position);
      // Nearer tags a little brighter, farther ones fade, so depth still reads.
      slot.object.element.style.opacity = Math.min(1, Math.max(0.45, 10 / distance)).toFixed(2);
      slot.object.element.classList.toggle('brain-tag-selected', this.selected?.id === this.layout.memories[slot.index].id);
    }
    let changed = false;
    for (let i = 0; i < this.notedFlags.length; i += 1) {
      const value = 0;
      if (this.notedFlags[i] !== value) { this.notedFlags[i] = value; changed = true; }
    }
    if (changed) { (flags.array as Float32Array).set(this.notedFlags); flags.needsUpdate = true; }
    // The small floating label is not needed when the memory has its card.
    if (this.selected) this.memoryLabel.visible = !keep.has(this.layout.memoryIndex.get(this.selected.id) ?? -1);
  }

  // ---------- look ----------

  setTheme(theme: BrainTheme) {
    this.theme = theme;
    this.applyTheme();
  }

  private applyTheme() {
    const base = THEME_HUE[this.theme];
    const color = new THREE.Color();
    for (const item of this.colorables) {
      const attribute = item.geometry.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < item.hues.length; i += 1) {
        color.setHSL((base + item.hues[i] + 1) % 1, item.saturation[i], item.lightness[i]);
        attribute.setXYZ(i, color.r, color.g, color.b);
      }
      attribute.needsUpdate = true;
    }
  }

  /** Overall brightness (0.3–1.5), glow strength (0–1.5) and how bright a point must be to glow (0–0.8). */
  /** neuronSize: the size at the level you are in; neuronSizes: every level's (as saved). */
  setLook(look: Partial<{ brightness: number; glow: number; neuronSize: number; neuronSizes: Partial<Record<BrainLevel['kind'], number>>; threshold: number }>) {
    const { neuronSize, neuronSizes, ...rest } = look;
    this.look = { ...this.look, ...Object.fromEntries(Object.entries(rest).filter(([, value]) => typeof value === 'number')) };
    if (neuronSizes) this.neuronSizes = { ...this.neuronSizes, ...neuronSizes };
    if (typeof neuronSize === 'number') this.neuronSizes[this.path[this.path.length - 1].kind] = neuronSize;
  }

  getLook() {
    return { ...this.look, neuronSize: this.neuronSizes[this.path[this.path.length - 1].kind], neuronSizes: { ...this.neuronSizes } };
  }

  setGrowth(value: number) {
    this.uniforms.growth.value = value;
  }

  // ---------- moving around ----------

  private flyTo(target: THREE.Vector3, distance: number, duration = 1.3) {
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    // Look at a galaxy from outside the brain, not through the core.
    if (target.lengthSq() > 1) direction.lerp(target.clone().normalize(), 0.65).normalize();
    this.tween = {
      duration,
      from: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      start: this.clock.elapsedTime,
      to: target.clone().addScaledVector(direction, distance),
      toTarget: target.clone(),
    };
  }

  private setPath(path: BrainLevel[]) {
    this.path = path;
    const last = path[path.length - 1];
    this.autoRotate = last.kind === 'brain' || last.kind === 'core';
    // Innermost level: plain points; the words are on the note cards.
    this.uniforms.cardShapes.value = last.kind === 'cluster' || last.kind === 'sub' ? 0 : 1;
    this.levelLook = LEVEL_LOOK[last.kind];
    this.hovered = null;
    this.placeForLevel(true);
    if (last.kind !== 'brain' && this.openedStrip) this.openStrip(null);
    this.lastLevelSwitch = this.clock.elapsedTime;
    this.wheelPush = 0;
    if (last.kind === 'brain' || last.kind === 'core') this.focusTarget = { center: new THREE.Vector3(), fade: 0, radius: 1000 };
    else if (last.kind === 'galaxy') {
      const galaxy = this.layout.galaxies.find((item) => item.id === last.id)!;
      this.levelReach = this.extent('galaxy', galaxy.id);
      // Everything in it stays lit (the fade starts only past its farthest memory).
      this.focusTarget = { center: galaxy.center.clone(), fade: 1, radius: Math.max(galaxy.radius * 1.25, this.levelReach * 1.02) };
    } else if (last.kind === 'cluster') {
      const cluster = this.layout.clusters.get(last.id)!;
      this.levelReach = this.extent('cluster', cluster.id);
      this.focusTarget = { center: cluster.center.clone(), fade: 1, radius: Math.max(cluster.radius * 1.6, this.levelReach * 1.02) };
    } else if (last.kind === 'sub') {
      const sub = this.layout.subs.get(last.id)!;
      this.levelReach = this.extent('sub', sub.id);
      this.focusTarget = { center: sub.center.clone(), fade: 1, radius: Math.max(sub.radius * 1.4, this.levelReach * 1.02) };
    }
    this.placeHereMarker();
    this.memSizeTarget = (SIZE_PIXELS[last.kind] * this.levelViewDistance()) / 320;
    // Inside a group the camera looks in towards the centre, so the core would sit behind whatever
    // you look at (11-25): it shows only on the whole brain and in the core's view.
    this.coreGroup.visible = last.kind === 'brain' || last.kind === 'core';
    this.options.onLevelChange?.(path);
  }

  /**
   * The core's view (11-23, user): close beside her core, which stays in the middle of the view,
   * and turn round it to see the groups around like stars in the night sky (not inside it: then
   * the core is out of sight and it feels like you flew too far). Click or wheel into a group.
   */
  enterCore() {
    this.select(null);
    this.flyTo(new THREE.Vector3(), CORE_VIEW_DISTANCE, 1.6);
    this.setPath([this.path[0], { id: 'core', kind: 'core', name: '核心视角' }]);
  }

  /**
   * How far a group's or topic's memories really reach from its middle (11-25, user: the ring did
   * not hold all of a topic — with many memories they spread well past the nominal radius).
   */
  extent(kind: 'galaxy' | 'cluster' | 'sub', id: string) {
    const center = kind === 'galaxy' ? this.layout.galaxies.find((item) => item.id === id)?.center : kind === 'sub' ? this.layout.subs.get(id)?.center : this.layout.clusters.get(id)?.center;
    if (!center) return 0;
    let reach = 0;
    for (const memory of this.layout.memories) {
      if ((kind === 'galaxy' ? memory.galaxyId : kind === 'sub' ? memory.subId : memory.clusterId) !== id || memory.birth > this.uniforms.growth.value) continue;
      reach = Math.max(reach, this.placeAt(memory, kind).distanceTo(center));
    }
    return reach;
  }

  /** Neurons in the part you are looking at (the whole brain, a group or a topic). */
  neuronsHere() {
    const last = this.path[this.path.length - 1];
    let count = 0;
    for (const memory of this.layout.memories) {
      if (memory.birth > this.uniforms.growth.value || memory.birth >= 98) continue;
      if (this.inLevel(memory, last)) count += 1;
    }
    return count;
  }

  enterGalaxy(id: string) {
    const galaxy = this.layout.galaxies.find((item) => item.id === id);
    if (!galaxy) return;
    this.select(null);
    // Far enough that everything in it is on screen.
    this.flyTo(galaxy.center, Math.max(galaxy.radius * 2.4, this.extent('galaxy', id) * 2.3));
    this.setPath([this.path[0], { id, kind: 'galaxy', name: galaxy.name }]);
  }

  /** Into the category with this name; false when the brain has none. */
  enterCategory(name: string) {
    const galaxy = this.layout.galaxies.find((item) => item.name === name);
    if (galaxy) this.enterGalaxy(galaxy.id);
    return Boolean(galaxy);
  }

  enterCluster(id: string) {
    const cluster = this.layout.clusters.get(id);
    if (!cluster) return;
    const galaxy = this.layout.galaxies.find((item) => item.id === cluster.galaxyId)!;
    this.select(null);
    this.flyTo(cluster.center, Math.max(cluster.radius * 2.3, this.extent('cluster', id) * 2.3));
    this.setPath([this.path[0], { id: galaxy.id, kind: 'galaxy', name: galaxy.name }, { id, kind: 'cluster', name: cluster.name }]);
  }

  goTo(depth: number) {
    const level = this.path[depth];
    if (!level || level.kind === 'brain') {
      this.select(null);
      this.flyTo(new THREE.Vector3(), BRAIN_RADIUS * 3.1);
      this.setPath([this.path[0]]);
    } else if (level.kind === 'core') this.enterCore();
    else if (level.kind === 'galaxy') this.enterGalaxy(level.id);
    else if (level.kind === 'sub') this.enterSub(level.id);
    else this.enterCluster(level.id);
  }

  back() {
    this.goTo(Math.max(0, this.path.length - 2));
  }

  /** Fly to a memory and light it up. */
  focusMemory(id: string) {
    const index = this.layout.memoryIndex.get(id);
    if (index === undefined) return;
    const memory = this.layout.memories[index];
    if (memory.subId) this.enterSub(memory.subId); else this.enterCluster(memory.clusterId);
    // To where it will be: from the whole brain it is only now flying into its topic, and aiming at
    // where it still was ended in empty space (12-29, user: 视图放大了但没有在对应的点上).
    this.flyTo(this.targetOf(memory), 5.5, 1.6);
    this.select(memory);
    this.activation[index] = 1.2;
  }

  /**
   * Memories that match a message (trial conversations, 11-23): scored by shared two-character
   * pieces with the memory, its topic and its category; at least `min`, topped up from the best
   * matching category when the words alone find too few.
   */
  recall(message: string, min = 6, max = 8) {
    const text = message.replace(/[\s，。！？、,.!?]/gu, '');
    const pieces = new Set<string>();
    for (let i = 0; i < text.length - 1; i += 1) pieces.add(text.slice(i, i + 2));
    const galaxyName = new Map(this.layout.galaxies.map((galaxy) => [galaxy.id, galaxy.name]));
    const scored = this.layout.memories
      .map((memory, index) => {
        if (memory.birth > this.uniforms.growth.value) return { index, score: 0 };
        const topic = this.layout.clusters.get(memory.clusterId)?.name ?? '';
        let score = 0;
        for (const piece of pieces) {
          // The topic counts most; a word that merely appears in a sentence counts little.
          if (topic.includes(piece)) score += 5;
          if (memory.summary.includes(piece)) score += 1.5;
          if (memory.text.includes(piece)) score += 0.5;
          if ((galaxyName.get(memory.galaxyId) ?? '').includes(piece)) score += 1;
        }
        return { index, score: score + memory.importance * 0.5 };
      })
      .filter((item) => item.score >= 1)
      .sort((a, b) => b.score - a.score);
    // One or two from each matching topic first, so the answer draws on different things.
    const picked: number[] = [];
    const perTopic = new Map<string, number>();
    const summaries = new Set<string>();
    for (const item of scored) {
      if (picked.length >= max) break;
      const topic = this.layout.memories[item.index].clusterId;
      const summary = this.layout.memories[item.index].summary;
      // Different things: one memory per summary, at most two per topic.
      if ((perTopic.get(topic) ?? 0) >= 2 || summaries.has(summary)) continue;
      summaries.add(summary);
      perTopic.set(topic, (perTopic.get(topic) ?? 0) + 1);
      picked.push(item.index);
    }
    if (picked.length < min) {
      const galaxy = scored[0] ? this.layout.memories[scored[0].index].galaxyId : this.layout.galaxies[0].id;
      const pool = this.layout.memories.map((memory, index) => ({ index, memory }))
        .filter(({ index, memory }) => memory.galaxyId === galaxy && memory.birth <= this.uniforms.growth.value && !picked.includes(index))
        .sort((a, b) => b.memory.importance - a.memory.importance);
      for (const { index, memory } of pool) {
        if (picked.length >= min) break;
        if (summaries.has(memory.summary)) continue;
        summaries.add(memory.summary);
        picked.push(index);
      }
    }
    return picked.map((index) => this.layout.memories[index]);
  }

  search(query: string) {
    const words = query.trim().toLowerCase();
    if (!words) return [];
    return this.layout.memories.filter((memory) => memory.text.toLowerCase().includes(words)
      || this.layout.clusters.get(memory.clusterId)?.name.toLowerCase().includes(words)).slice(0, 30);
  }

  private select(memory: PlacedMemory | null) {
    this.selected = memory;
    this.memoryLabel.visible = Boolean(memory);
    if (memory) {
      this.memoryLabel.position.copy(memory.position);
      this.memoryLabel.element.textContent = memory.text;
    }
    this.options.onSelect?.(memory);
  }

  private onPointerDown = (event: PointerEvent) => { this.pointerDown = { x: event.clientX, y: event.clientY }; };

  private onPointerUp = (event: PointerEvent) => {
    if (!this.pointerDown || Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y) > 5) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const last = this.path[this.path.length - 1];
    const hit = this.findHovered(event.clientX, event.clientY);
    if (hit?.kind === 'strip') { this.openStrip(hit.id as 'memory' | 'delete'); return; }
    if (hit?.kind === 'core') { this.options.onSelectCore?.(); this.enterCore(); return; }
    if (hit?.kind === 'experience') { this.selectExperience(hit.id); return; }
    if (hit?.kind === 'galaxy') { this.enterGalaxy(hit.id); return; }
    if (hit?.kind === 'cluster') { this.enterCluster(hit.id); return; }
    if (hit?.kind === 'sub') { this.enterSub(hit.id); return; }
    if (hit?.kind === 'memory') {
      const memory = this.layout.memories[this.layout.memoryIndex.get(hit.id)!];
      this.select(memory);
      this.activation[this.layout.memoryIndex.get(hit.id)!] = 1;
      return;
    }
    const nearest = <T>(items: T[], center: (item: T) => THREE.Vector3, radius: (item: T) => number) => {
      let best: T | null = null; let bestDistance = Infinity;
      for (const item of items) {
        const point = center(item);
        if (ray.ray.distanceToPoint(point) > radius(item)) continue;
        const distance = point.distanceTo(this.camera.position);
        if (distance < bestDistance) { best = item; bestDistance = distance; }
      }
      return best;
    };
    if (last.kind === 'brain' || last.kind === 'core') {
      const galaxy = nearest(this.layout.galaxies, (item) => item.center, (item) => item.radius * 0.9);
      if (galaxy) this.enterGalaxy(galaxy.id);
      return;
    }
    const galaxyId = this.path[1].id;
    const clusters = [...this.layout.clusters.values()].filter((cluster) => cluster.galaxyId === galaxyId);
    if (last.kind === 'galaxy') {
      const cluster = nearest(clusters, (item) => item.center, (item) => item.radius * 1.3);
      if (cluster) this.enterCluster(cluster.id);
      return;
    }
    if (!this.atLeaf()) {
      const subs = this.layout.clusters.get(last.id)!.subIds.map((id) => this.layout.subs.get(id)!);
      const sub = nearest(subs, (item) => item.center, (item) => item.radius * 1.2);
      if (sub) this.enterSub(sub.id);
      return;
    }
    const memories = this.layout.memories.filter((memory) => this.inLevel(memory, last) && memory.birth <= this.uniforms.growth.value);
    const scale = this.camera.position.distanceTo(this.controls.target) * 0.03;
    const memory = nearest(memories, (item) => item.position, () => Math.max(0.35, scale));
    if (memory) {
      this.select(memory);
      this.activation[this.layout.memoryIndex.get(memory.id)!] = 1;
    } else {
      const cluster = nearest(clusters, (item) => item.center, (item) => item.radius * 1.3);
      if (cluster && cluster.id !== last.id) this.enterCluster(cluster.id);
    }
  };

  private onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') this.back(); };

  /** How close and how far the camera may be at the current level. */
  private distanceRange() {
    const last = this.path[this.path.length - 1];
    if (last.kind === 'galaxy') {
      const galaxy = this.layout.galaxies.find((item) => item.id === last.id)!;
      return { max: Math.max(galaxy.radius * 4, this.levelReach * 3.5), min: galaxy.radius * 1.1 };
    }
    if (last.kind === 'cluster') {
      const cluster = this.layout.clusters.get(last.id)!;
      return { max: Math.max(cluster.radius * 4, this.levelReach * 3.5), min: cluster.radius * 0.7 };
    }
    if (last.kind === 'sub') {
      const sub = this.layout.subs.get(last.id)!;
      return { max: Math.max(sub.radius * 4, this.levelReach * 3.5), min: sub.radius * 0.6 };
    }
    if (last.kind === 'core') return { max: CORE_VIEW_DISTANCE * 2.2, min: CORE_VIEW_DISTANCE * 0.6 };
    return { max: BRAIN_RADIUS * 4.6, min: BRAIN_RADIUS * 1.6 };
  }

  /** Enters the galaxy / cluster nearest the mouse pointer on screen. False at the innermost level. */
  private enterUnderPointer(event: WheelEvent) {
    const last = this.path[this.path.length - 1];
    if (this.atLeaf()) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    // On the whole brain, wheeling in near the middle (where the opening shows the core) goes to the core's view.
    if (last.kind === 'brain') {
      const core = new THREE.Vector3().project(this.camera);
      const cx = rect.left + (core.x + 1) * rect.width / 2; const cy = rect.top + (1 - core.y) * rect.height / 2;
      if (Math.hypot(cx - event.clientX, cy - event.clientY) < Math.min(rect.width, rect.height) * 0.16) { this.enterCore(); return true; }
    }
    const items = last.kind === 'cluster'
      ? this.layout.clusters.get(last.id)!.subIds.map((id) => ({ center: this.layout.subs.get(id)!.center, id }))
      : last.kind === 'brain' || last.kind === 'core'
      ? this.layout.galaxies.map((galaxy) => ({ center: galaxy.center, id: galaxy.id }))
      : [...this.layout.clusters.values()].filter((cluster) => cluster.galaxyId === last.id).map((cluster) => ({ center: cluster.center, id: cluster.id }));
    let best: string | null = null; let bestDistance = Infinity;
    const projected = new THREE.Vector3();
    for (const item of items) {
      projected.copy(item.center).project(this.camera);
      if (projected.z > 1) continue;
      const x = rect.left + (projected.x + 1) * rect.width / 2;
      const y = rect.top + (1 - projected.y) * rect.height / 2;
      const distance = Math.hypot(x - event.clientX, y - event.clientY);
      if (distance < bestDistance) { best = item.id; bestDistance = distance; }
    }
    if (!best) return false;
    if (last.kind === 'brain' || last.kind === 'core') this.enterGalaxy(best); else if (last.kind === 'cluster') this.enterSub(best); else this.enterCluster(best);
    return true;
  }

  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const now = this.clock.elapsedTime;
    if (this.tween || now - this.lastLevelSwitch < 0.6) return;
    const zoomIn = event.deltaY < 0;
    const { min, max } = this.distanceRange();
    const distance = this.camera.position.distanceTo(this.controls.target);
    const step = Math.pow(0.88, Math.min(3, Math.max(0.5, Math.abs(event.deltaY) / 100)));
    let next = zoomIn ? distance * step : distance / step;
    // At the edge a couple more notches are needed, so a level is not left by accident.
    if (zoomIn && next < min) {
      next = min;
      this.wheelPush = Math.max(0, this.wheelPush) + 1;
      if (this.wheelPush >= 2 && this.enterUnderPointer(event)) { this.wheelPush = 0; return; }
    } else if (!zoomIn && next > max) {
      next = max;
      this.wheelPush = Math.min(0, this.wheelPush) - 1;
      if (this.wheelPush <= -2 && this.path.length > 1) { this.wheelPush = 0; this.back(); return; }
    } else {
      this.wheelPush = 0;
    }
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(direction, next);
    window.clearTimeout(this.wheelSettle);
    this.wheelSettle = window.setTimeout(() => this.options.onViewSettled?.(), 700);
  };
  private wheelSettle = 0;
  private lastHoverCheck = 0;

  /** Where the camera is, in words and numbers (for the trial log). */
  describeView() {
    const distance = this.camera.position.distanceTo(this.controls.target);
    const fromCore = this.camera.position.length();
    const round = (value: number) => Math.round(value * 10) / 10;
    return {
      camera: this.camera.position.toArray().map(round),
      distanceToTarget: round(distance),
      inside: fromCore < BRAIN_RADIUS * 1.05,
      level: this.path.map((level) => level.name).join(' › '),
      selected: this.selected?.text ?? null,
      target: this.controls.target.toArray().map(round),
    };
  }

  // ---------- thinking ----------

  private wave(delay: number, strength = 1, duration = 2.2) {
    this.waves.push({ duration, start: this.clock.elapsedTime + delay, strength });
  }

  private sendSignal(points: THREE.Vector3[], delay: number, duration: number, size: number, onArrive?: () => void) {
    if (this.signals.length >= SIGNAL_SLOTS) this.signals.shift();
    this.signals.push({ curve: new THREE.CatmullRomCurve3(points, false, 'centripetal'), duration, onArrive, size, start: this.clock.elapsedTime + delay });
  }

  /** From a memory through its cluster and galaxy, then in to the core. */
  private corePath(memory: PlacedMemory) {
    const cluster = this.layout.clusters.get(memory.clusterId)!;
    const galaxy = this.layout.galaxies.find((item) => item.id === memory.galaxyId)!;
    const bend = galaxy.center.clone().multiplyScalar(0.42).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(6));
    const sub = memory.subId ? this.layout.subs.get(memory.subId) : undefined;
    if (this.targetOf(memory) !== memory.home) return [memory.position.clone(), memory.position.clone().multiplyScalar(0.5).add(bend.clone().multiplyScalar(0.3)), new THREE.Vector3()];
    return [memory.position.clone(), ...(sub ? [sub.center.clone()] : []), cluster.center.clone(), galaxy.center.clone(), bend, new THREE.Vector3()];
  }

  /**
   * One thought: your words come in, she searches (waves, regions shimmer), the memories used
   * light up and send their light out through the shell together — her reply.
   */
  think(memoryIds?: string[], onDone?: () => void, experienceId?: string | null) {
    const random = Math.random;
    const visible = this.layout.memories.filter((memory) => memory.birth <= this.uniforms.growth.value);
    if (!visible.length) return;
    let picked = (memoryIds ?? []).map((id) => this.layout.memories[this.layout.memoryIndex.get(id) ?? -1]).filter(Boolean);
    if (!picked.length) {
      const important = visible.filter((memory) => memory.importance > 0.3);
      const pool = important.length ? important : visible;
      const count = 3 + Math.floor(random() * 4);
      picked = Array.from({ length: count }, () => pool[Math.floor(random() * pool.length)]);
    }
    this.arcBoost.target = 2;
    // One experience at most (how to do it), lit inside while the memories light outside.
    const usable = this.crystals.filter((crystal) => !this.heldExperiences.some((item) => item.id === crystal.experience.id));
    const experienceToUse = experienceId === undefined && usable.length && random() < 0.6
      ? usable[Math.floor(random() * usable.length)].experience.id : experienceId;
    if (experienceToUse) { this.useExperience(experienceToUse, 1.6); this.recordExperienceUse(experienceToUse); }
    // 11-23: the thought starts as a ripple from the centre (no dot coming in); then the regions
    // searched shimmer; then from each memory found three small dots, big to small, run back to
    // the core along their own path.
    this.wave(0, 1.0, 3.2);
    this.wave(1.1, 0.7, 3.4);
    const galaxies = new Set(picked.map((memory) => memory.galaxyId));
    const candidates = visible.filter((memory) => galaxies.has(memory.galaxyId));
    for (let i = 0; i < 80; i += 1) {
      const memory = candidates[Math.floor(random() * candidates.length)];
      const index = this.layout.memoryIndex.get(memory.id)!;
      window.setTimeout(() => { this.activation[index] = Math.max(this.activation[index], 0.35 + random() * 0.3); }, 700 + random() * 1800);
    }
    let arrived = 0;
    const total = picked.length * 3;
    picked.forEach((memory, i) => {
      const index = this.layout.memoryIndex.get(memory.id)!;
      const path = this.corePath(memory);
      window.setTimeout(() => { this.activation[index] = 1.6; }, 2300 + i * 180);
      [2.2, 1.5, 1.0].forEach((size, k) => {
        this.sendSignal(path, 2.5 + i * 0.22 + k * 0.2, 2.8, size, () => {
          arrived += 1;
          this.coreFlare = Math.min(2.4, this.coreFlare + 0.3);
          // When the last one is in, the thought is complete: one wave from the core.
          if (arrived === total) { this.wave(0, 1.1, 2.6); window.setTimeout(() => { this.arcBoost.target = 1; }, 1000); onDone?.(); }
        });
      });
    });
  }

  // ---------- experiences (11-23) ----------

  /**
   * The experience region: one crystal per experience, round the core (between the core's rings
   * and the inner orbits) — outside is what she knows, inside is how she does things. Grouped by
   * area: each area leans one way.
   */
  setExperiences(experiences: Experience[]) {
    this.experienceList = experiences;
    const angles = new Map(this.crystals.map((crystal) => [crystal.experience.id, crystal.orbit.angle]));
    for (const crystal of this.crystals) crystal.label.removeFromParent();
    this.crystalGroup.clear();
    this.crystals.length = 0;
    // 11-24 (user): like a Dyson swarm round the core — each area has its own tilted ring at about
    // the second core ring, and its crystals travel round it.
    const areas = [...new Set(experiences.map((experience) => experience.area))];
    const random = seededRandom(31);
    // 11-24 (user): round and solid, not diamonds, no ring.
    const geometry = new THREE.SphereGeometry(0.55, 32, 20);
    const rings = areas.map((_, a) => {
      const y = 1 - ((a + 0.5) / areas.length) * 2;
      const r = Math.sqrt(1 - y * y);
      const theta = a * Math.PI * (3 - Math.sqrt(5));
      const normal = new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r);
      const helper = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(normal, helper).normalize();
      const v = new THREE.Vector3().crossVectors(normal, u).normalize();
      const radius = 5.9 + a * 0.28;
      // The ring itself: a faint dashed circle.
      const points: THREE.Vector3[] = [];
      for (let k = 0; k <= 160; k += 1) {
        if (k % 4 === 3) continue;
        const angle = (k / 160) * Math.PI * 2;
        points.push(u.clone().multiplyScalar(Math.cos(angle) * radius).addScaledVector(v, Math.sin(angle) * radius));
        const angle2 = ((k + 1) / 160) * Math.PI * 2;
        points.push(u.clone().multiplyScalar(Math.cos(angle2) * radius).addScaledVector(v, Math.sin(angle2) * radius));
      }
      const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.2, transparent: true }));
      line.userData.experienceRing = true;
      this.crystalGroup.add(line);
      return { direction: random() < 0.5 ? 1 : -1, radius, u, v };
    });
    const perArea = new Map<string, number>();
    experiences.forEach((experience) => {
      const a = areas.indexOf(experience.area);
      const ring = rings[a];
      const place = perArea.get(experience.area) ?? 0;
      perArea.set(experience.area, place + 1);
      const count = experiences.filter((item) => item.area === experience.area).length;
      const orbit = { angle: (place / count) * Math.PI * 2 + random() * 0.4, radius: ring.radius, speed: ring.direction * (0.12 + random() * 0.06), u: ring.u, v: ring.v };
      const position = new THREE.Vector3();
      const faces = new THREE.ShaderMaterial({ fragmentShader: ORB_FRAGMENT, uniforms: { gain: { value: 1 }, tint: { value: new THREE.Color() } }, vertexShader: GOLD_VERTEX });
      const mesh = new THREE.Group();
      mesh.add(new THREE.Mesh(geometry, faces));
      mesh.rotation.set(random() * 0.6, random() * Math.PI, random() * 0.6);
      this.crystalGroup.add(mesh);
      const element = document.createElement('div');
      element.className = 'brain-label brain-label-crystal';
      element.textContent = experience.title;
      const label = new CSS2DObject(element);
      label.visible = false;
      this.root.add(label);
      orbit.angle = angles.get(experience.id) ?? orbit.angle;
      this.crystals.push({ experience, faces, flare: 0, hover: 0, label, mesh, orbit, position, spin: 0.15 + random() * 0.3 });
    });
    if (!this.crystalGroup.parent) this.root.add(this.crystalGroup);
  }

  experience(id: string) {
    return this.crystals.find((crystal) => crystal.experience.id === id)?.experience ?? null;
  }

  /** Open an experience's page (and light its crystal). */
  selectExperience(id: string | null) {
    this.selectedExperience = id;
    const crystal = this.crystals.find((item) => item.experience.id === id);
    if (crystal) crystal.flare = Math.max(crystal.flare, 1);
    this.options.onSelectExperience?.(crystal?.experience ?? null);
  }

  /**
   * The one experience that fits a message best (two-character pieces shared with when it is used,
   * its title and area), or null when none fits well. Only one is ever used for a task.
   */
  matchExperience(message: string) {
    const text = message.replace(/[\s，。！？、,.!?"“”]/gu, '');
    const pieces = new Set<string>();
    for (let i = 0; i < text.length - 1; i += 1) pieces.add(text.slice(i, i + 2));
    let best: Experience | null = null; let bestScore = 0;
    for (const { experience } of this.crystals) {
      if (this.heldExperiences.some((item) => item.id === experience.id)) continue;
      let score = 0;
      for (const piece of pieces) {
        if (experience.title.includes(piece)) score += 3;
        if (experience.when.includes(piece)) score += 1.5;
      }
      if (score > bestScore) { best = experience; bestScore = score; }
    }
    return bestScore >= 3 ? best : null;
  }

  /** She uses an experience: its crystal lights up and its light goes into the core. */
  private useExperience(id: string, delay: number) {
    const crystal = this.crystals.find((item) => item.experience.id === id);
    if (!crystal) return;
    window.setTimeout(() => {
      crystal.flare = 2;
      const bend = crystal.position.clone().multiplyScalar(0.5).add(new THREE.Vector3(0, 1, 0));
      [1.8, 1.2].forEach((size, k) => this.sendSignal([crystal.position.clone(), bend, new THREE.Vector3()], 0.3 + k * 0.25, 1.4, size));
    }, delay * 1000 - 300);
  }

  /**
   * One use of an experience (trial: the result is made up). Usually the way in use; now and then
   * a way still on trial, so new ways get their chance. Then the record decides which way is best.
   */
  private recordExperienceUse(id: string) {
    const experience = this.experienceList.find((item) => item.id === id);
    if (!experience) return;
    const untried = experience.versions.map((version, index) => ({ index, version })).filter(({ index, version }) => index !== experience.main && version.uses < 5);
    const index = untried.length && Math.random() < 0.4 ? untried[Math.floor(Math.random() * untried.length)].index : experience.main;
    const version = experience.versions[index];
    const chance = version.quality ?? (version.wins + 1) / (version.uses + 2);
    const success = Math.random() < chance;
    version.uses += 1;
    if (success) version.wins += 1;
    if (index === experience.main) experience.recentFails = success ? 0 : experience.recentFails + 1;
    experience.idleDays = 0;
    this.lastExperienceUse = { id, success, version: index };
    const best = bestVersion(experience);
    if (best !== experience.main) {
      const before = experience.versions[experience.main];
      experience.main = best;
      experience.recentFails = 0;
      const now = experience.versions[best];
      this.options.onExperienceNews?.(`「${experience.title}」换成了${now.by}的做法：试了 ${now.uses} 次成功 ${now.wins} 次，比${before.by}原来的更稳。`);
    }
  }

  /** A new experience (or a new way for one that exists) goes onto the memory strip for two days. */
  addPendingExperience(draft: Experience, targetId: string | null) {
    this.pendingExperienceCount += 1;
    const item = { across: (Math.random() - 0.5) * 1.2, along: (Math.random() - 0.5) * 1.7, created: this.brainDay, draft, id: `xpending-${this.pendingExperienceCount}`, targetId };
    this.pendingExperiences.push(item);
    this.refreshKeepingPoints();
    return item;
  }

  /** Trial: one of them learned something just now. */
  learnExperience() {
    const fresh = LEARNED_SAMPLES.filter((sample) => sample.forTitle
      ? !this.experienceList.find((item) => item.title === sample.forTitle)?.versions.some((version) => version.by === sample.version.by)
      : !this.experienceList.some((item) => item.title === sample.title))
      .filter((sample) => !this.pendingExperiences.some((item) => item.draft.title === sample.title && item.draft.versions[0].by === sample.version.by));
    if (!fresh.length) return null;
    const sample = fresh[Math.floor(Math.random() * fresh.length)];
    const target = sample.forTitle ? this.experienceList.find((item) => item.title === sample.forTitle) ?? null : null;
    const draft: Experience = { area: sample.area, id: '', idleDays: 0, main: 0, recentFails: 0, source: sample.source, title: sample.title, versions: [{ ...sample.version }], when: sample.when };
    return this.addPendingExperience(draft, target?.id ?? null);
  }

  /**
   * You corrected her: your own words go straight in as an experience (no two-day wait — this is
   * the surest kind), lit as it arrives.
   */
  learnFromCorrection(message: string, by = '你') {
    if (!looksLikeCorrection(message)) return null;
    // The name is what you asked for, without the "不对，下次要…" in front.
    const core = message.replace(/^(不对|不是这样|不要这样|别这样)[，,。!！\s]*/u, '').replace(/^(下次|以后)(要|记得)?/u, '');
    const title = core.replace(/[，。！？,.!?].*$/u, '').slice(0, 12) || message.slice(0, 12);
    const draft: Experience = { area: '你教的', id: '', idleDays: 0, main: 0, recentFails: 0, source: 'corrected', title, versions: [{ avoid: [], by, check: '你没再纠正', learnedFrom: `你说：「${message}」`, steps: [message], uses: 0, wins: 0 }], when: `和「${title}」有关的时候` };
    return this.injectExperience({ across: 0, along: 0, created: this.brainDay, draft, id: 'corrected', targetId: null });
  }

  editPendingExperience(id: string, change: { title?: string; when?: string; steps?: string[]; avoid?: string[]; check?: string }) {
    const item = this.pendingExperiences.find((entry) => entry.id === id);
    if (!item) return null;
    if (change.title) item.draft.title = change.title;
    if (change.when) item.draft.when = change.when;
    const version = item.draft.versions[0];
    if (change.steps?.length) version.steps = change.steps.slice(0, 5);
    if (change.avoid) version.avoid = change.avoid;
    if (change.check) version.check = change.check;
    // Changed: its two days start again.
    item.created = this.brainDay;
    this.refreshKeepingPoints();
    return item;
  }

  deletePendingExperience(id: string) {
    const at = this.pendingExperiences.findIndex((entry) => entry.id === id);
    if (at >= 0) this.pendingExperiences.splice(at, 1);
    this.refreshKeepingPoints();
  }

  pendingExperienceDaysLeft(id: string) {
    const item = this.pendingExperiences.find((entry) => entry.id === id);
    return item ? Math.max(0, PENDING_DAYS - (this.brainDay - item.created)) : 0;
  }

  /** Into the brain: a new orb on its area's ring, or one more way of an existing experience. */
  private injectExperience(item: (typeof this.pendingExperiences)[number]) {
    const target = item.targetId ? this.experienceList.find((entry) => entry.id === item.targetId) : null;
    let experience: Experience;
    if (target) {
      target.versions.push(item.draft.versions[0]);
      experience = target;
      this.options.onExperienceNews?.(`${item.draft.versions[0].by}给「${target.title}」加了一个新做法，先试用几次，比原来的好就换上。`);
    } else {
      experience = { ...item.draft, id: `x${this.experienceList.length}-${Date.now() % 100000}` };
      this.experienceList.push(experience);
      this.setExperiences(this.experienceList);
      this.options.onExperienceNews?.(item.draft.source === 'corrected' ? `记下了，你教的直接放进经验里：「${experience.title}」。` : `新经验「${experience.title}」放进去了（${item.draft.versions[0].by}总结的）。`);
    }
    const crystal = this.crystals.find((entry) => entry.experience.id === experience.id);
    if (crystal) {
      crystal.flare = 2;
      const from = this.stripPointNear('memory', crystal.position);
      this.sendSignal([from, crystal.position.clone().multiplyScalar(1.6), crystal.position.clone()], 0, 1.6, 1.6);
    }
    this.refreshKeepingPoints();
    return experience;
  }

  /**
   * The guard on experiences, stricter than on memories: one that failed twice running or has not
   * been used for 30 days is taken out (its orb dims, it is not used) and you are asked. Never
   * deleted without your word.
   */
  private checkExperiences(now: number) {
    if (now < this.nextExperienceCheck || this.heldExperiences.length >= 6) return;
    this.nextExperienceCheck = now + 6 + Math.random() * 4;
    const found = this.experienceList.find((experience) => !this.heldExperiences.some((item) => item.id === experience.id)
      && (this.keptExperienceUntil.get(experience.id) ?? -1) <= this.brainDay && experienceProblem(experience));
    if (!found) return;
    const crystal = this.crystals.find((entry) => entry.experience.id === found.id);
    const hold = () => {
      this.heldExperiences.push({ across: (Math.random() - 0.5) * 1.2, along: (Math.random() - 0.5) * 1.7, id: found.id, reason: experienceProblem(found)!, reminders: 0, reportDay: this.brainDay });
      this.refreshKeepingPoints();
    };
    if (!crystal) { hold(); return; }
    crystal.flare = 1.2;
    this.sendSignal([crystal.position.clone(), crystal.position.clone().multiplyScalar(1.8), this.stripPointNear('delete', crystal.position)], 0, 1.6, 1.4, hold);
  }

  decideHeldExperience(id: string, decision: 'delete' | 'keep' | 'later') {
    const item = this.heldExperiences.find((entry) => entry.id === id);
    if (!item) return;
    if (decision === 'later') { item.reportDay = this.brainDay + REMIND_AFTER_DAYS; item.reminders += 1; this.refreshKeepingPoints(); return; }
    this.heldExperiences.splice(this.heldExperiences.indexOf(item), 1);
    const experience = this.experienceList.find((entry) => entry.id === id);
    if (decision === 'delete') {
      if (this.selectedExperience === id) this.selectExperience(null);
      this.experienceList.splice(this.experienceList.findIndex((entry) => entry.id === id), 1);
      this.setExperiences(this.experienceList);
    } else if (experience) {
      // Kept: back in use, left alone for a while; its count of failures starts again.
      experience.recentFails = 0;
      experience.idleDays = 0;
      this.keptExperienceUntil.set(id, this.brainDay + KEPT_DAYS);
      const crystal = this.crystals.find((entry) => entry.experience.id === id);
      if (crystal) crystal.flare = 1.6;
    }
    this.refreshKeepingPoints();
  }

  heldExperiencesToAsk() {
    return this.heldExperiences.filter((item) => item.reportDay <= this.brainDay);
  }

  private updateCrystals(dt: number) {
    if (!this.crystals.length) return;
    const last = this.path[this.path.length - 1];
    // Shown on the whole brain (small, round the core) and in the core's view; not inside a galaxy.
    const shown = last.kind === 'core' ? 1 : last.kind === 'brain' ? 0.8 : 0;
    const tint = new THREE.Color().setHSL(THEME_HUE[this.theme] + 0.06, 0.45, 0.78);
    // Seen from the whole brain the experience rings are drawn much wider, so they read around the
    // core (11-25, user: they were too small there); in the core's view they come back to their
    // own size round the core, easing between the two.
    const wide = last.kind === 'brain' ? Math.max(1, (BRAIN_RADIUS * 0.3) / 6.6) : 1;
    this.experienceSpread += (wide - this.experienceSpread) * Math.min(1, dt * 2.5);
    const spread = this.experienceSpread;
    for (const child of this.crystalGroup.children) {
      if (!child.userData.experienceRing) continue;
      child.scale.setScalar(spread);
      const material = (child as THREE.LineSegments).material as THREE.LineBasicMaterial;
      material.color.copy(tint); material.opacity = 0.22 * shown * this.look.brightness;
      child.visible = shown > 0.01;
    }
    for (const crystal of this.crystals) {
      const hovered = this.hovered?.kind === 'experience' && this.hovered.id === crystal.experience.id;
      const selected = this.selectedExperience === crystal.experience.id;
      crystal.hover += ((hovered || selected ? 1 : 0) - crystal.hover) * Math.min(1, dt * 8);
      crystal.flare = crystal.flare > 0.01 ? crystal.flare * Math.exp(-dt * 0.7) : 0;
      crystal.mesh.rotation.y += dt * crystal.spin * (1 + crystal.flare * 3);
      // Travel round its ring (a little slower while it is being looked at).
      const orbit = crystal.orbit;
      orbit.angle += dt * orbit.speed * (1 - crystal.hover * 0.85);
      const radius = orbit.radius * spread;
      crystal.position.copy(orbit.u).multiplyScalar(Math.cos(orbit.angle) * radius).addScaledVector(orbit.v, Math.sin(orbit.angle) * radius);
      crystal.mesh.position.copy(crystal.position);
      crystal.label.position.copy(crystal.position).add(new THREE.Vector3(0, 1.3 * spread, 0));
      const held = this.heldExperiences.some((item) => item.id === crystal.experience.id);
      const light = shown * this.look.brightness * (1 + crystal.hover * 0.8 + crystal.flare * 1.6) * (held ? 0.22 : 1);
      crystal.faces.uniforms.tint.value.copy(tint);
      crystal.faces.uniforms.gain.value = 0.75 * light;
      crystal.mesh.visible = shown > 0.01;
      crystal.mesh.scale.setScalar(0.8 * spread * (1 + crystal.hover * 0.35 + crystal.flare * 0.25));
      // Names only in the core's view, for the one under the pointer, the open one, or one in use.
      crystal.label.visible = (last.kind === 'core' || last.kind === 'brain') && (crystal.hover > 0.3 || crystal.flare > 0.4);
    }
  }

  /** "记住新东西" (trial): a new memory goes onto the memory strip first. */
  learn() {
    const samples = [
      '你说下周要去体检，让我到时候提醒你。', '你对芒果过敏，以后点外卖要帮你留意。', '今天你说加班到很晚，回来就直接睡了。',
      '你说最近在追一部新番，很好看。', '你答应过妈妈周末回家吃饭。', '你说想学吉他，但一直没时间。', '那天你说起小时候养的那只狗，好像有点难过。',
    ];
    const text = samples[Math.floor(Math.random() * samples.length)];
    return this.addPending(text);
  }

  // ---------- frame ----------

  /** The page changed the view's size (a panel opened, the window resized). */
  fitToContainer() {
    this.resize();
  }

  /** Fly to a memory picked from the list (no-op if it is not in the brain). */
  showMemory(id: string) {
    if (this.layout.memoryIndex.has(id)) this.focusMemory(id);
  }

  /** Light these memories up for a while (a tag filter on the page). */
  /**
   * The living brain (2026-12-01): memories that are still warm from recent conversations glow a
   * little all the time (0–1 each; missing = cold). Flashes fade down to this instead of to dark.
   */
  setWarmth(levels: Map<string, number>) {
    this.warmth.fill(0);
    for (const [id, level] of levels) {
      const index = this.layout.memoryIndex.get(id);
      if (index !== undefined) this.warmth[index] = 0.12 + 0.38 * Math.max(0, Math.min(1, level));
    }
  }

  highlight(ids: Iterable<string>) {
    for (const id of ids) {
      const index = this.layout.memoryIndex.get(id);
      if (index !== undefined) this.activation[index] = Math.max(this.activation[index], 0.8);
    }
  }

  private onPointerLeave = () => { this.pointerAt = null; this.hovered = null; this.renderer.domElement.style.cursor = ''; };

  private resize = () => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.labelRenderer.setSize(width, height);
    this.controls?.handleResize();
    // Resizing reallocates the canvas and every bloom target (slow here): only when the size
    // really changed — the page reports the same size several times while it lays out, and the
    // kept renderer may already have it (12-02). The composer resizes the bloom pass too.
    if (`${width}x${height}` === this.kit.size) return;
    this.kit.size = `${width}x${height}`;
    this.renderer.setSize(width, height);
    this.composer?.setSize(width, height);
  };

  /**
   * How much bigger small moving lights are drawn when you look from far away, so they keep about
   * the same size on screen. Grows with the brain (11-25, user: with 150,000 memories the sphere is
   * much bigger and the thought's return lights became too small to see).
   */
  private viewScale() {
    const distance = this.camera.position.distanceTo(this.controls.target);
    return Math.min(4.5 * (BRAIN_RADIUS / 60), Math.max(1, distance / 28));
  }

  private updateSignals(now: number) {
    // A thought's lights: never smaller than before, bigger when far away (the size they had on a
    // 60-wide brain seen whole, kept as the brain grows).
    const far = Math.max(1, this.camera.position.distanceTo(this.controls.target) / 186);
    const position = this.signalGeometry.getAttribute('position') as THREE.BufferAttribute;
    const size = this.signalGeometry.getAttribute('size') as THREE.BufferAttribute;
    const color = this.signalGeometry.getAttribute('color') as THREE.BufferAttribute;
    const base = new THREE.Color().setHSL(THEME_HUE[this.theme], 1, 0.72);
    const hot = new THREE.Color(1, 0.97, 0.9);
    for (let slot = 0; slot < SIGNAL_SLOTS; slot += 1) {
      const signal = this.signals[slot];
      for (let k = 0; k < TRAIL; k += 1) {
        const i = slot * TRAIL + k;
        if (!signal) { size.setX(i, 0); continue; }
        const t = (now - signal.start) / signal.duration - k * 0.012;
        if (t < 0 || t > 1) { size.setX(i, 0); continue; }
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const point = signal.curve.getPoint(eased);
        position.setXYZ(i, point.x, point.y, point.z);
        const fade = 1 - k / TRAIL;
        size.setX(i, signal.size * far * fade * (k === 0 ? 1.4 : 1));
        const mix = k === 0 ? hot : base;
        color.setXYZ(i, mix.r * fade * 1.6, mix.g * fade * 1.6, mix.b * fade * 1.6);
      }
      if (signal && !signal.arrived && now - signal.start >= signal.duration) {
        signal.arrived = true;
        signal.onArrive?.();
      }
    }
    for (let i = this.signals.length - 1; i >= 0; i -= 1) {
      if (now - this.signals[i].start > this.signals[i].duration + 0.5) this.signals.splice(i, 1);
    }
    position.needsUpdate = true; size.needsUpdate = true; color.needsUpdate = true;
  }

  private lastDrawAt = 0;

  private loop = () => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.loop);
    // At most ~60 fps (12-02): on a 165 Hz screen every frame with bloom was 2.75× the GPU work
    // for no visible gain, and it starved the rest of the page (resizes, sliders, other views).
    const drawAt = performance.now();
    if (drawAt - this.lastDrawAt < 15) return;
    this.lastDrawAt = drawAt;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const now = this.clock.elapsedTime;
    this.uniforms.time.value = now;

    if (this.tween) {
      const t = Math.min(1, (now - this.tween.start) / this.tween.duration);
      const eased = 1 - (1 - t) ** 3;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, eased);
      this.controls.target.lerpVectors(this.tween.fromTarget, this.tween.toTarget, eased);
      if (t >= 1) this.tween = null;
    }
    // Turning by itself (whole brain only, and not while being dragged): around the screen's up axis.
    if (this.autoRotate && !this.tween && !this.dragging) {
      const offset = this.camera.position.clone().sub(this.controls.target);
      offset.applyAxisAngle(this.camera.up, dt * 0.06);
      this.camera.position.copy(this.controls.target).add(offset);
    }
    this.controls.update();
    this.uniforms.camPos.value.copy(this.camera.position);

    // Focus: things outside the galaxy / cluster you are in fade back.
    this.uniforms.focusCenter.value.lerp(this.focusTarget.center, Math.min(1, dt * 3));
    this.uniforms.focusRadius.value += (this.focusTarget.radius - this.uniforms.focusRadius.value) * Math.min(1, dt * 3);
    this.uniforms.focusFade.value += (this.focusTarget.fade - this.uniforms.focusFade.value) * Math.min(1, dt * 2.5);
    const ease = Math.min(1, dt * 2.5);
    this.uniforms.levelGain.value += (this.levelLook.gain * this.look.brightness - this.uniforms.levelGain.value) * ease;
    this.uniforms.maxPointSize.value += (this.levelLook.maxPoint - this.uniforms.maxPointSize.value) * ease;
    // The opening always faces the viewer and sits on the brain's own centre (11-23: tied to the
    // point looked at, it slid off the sphere while flying back out of a galaxy).
    this.uniforms.hollowAmount.value += (this.levelLook.hollow - this.uniforms.hollowAmount.value) * ease;
    this.uniforms.hollowOrigin.value.set(0, 0, 0);
    this.uniforms.hollowDir.value.copy(this.camera.position).normalize();
    this.updateHollowRing(now);
    this.updateArcs(dt);
    this.updateStripLinks(now);
    this.updateScanLines(now);
    this.nebulaGain.value += (this.levelLook.nebula - this.nebulaGain.value) * ease;
    this.memoryTwinkle.value += (this.levelLook.twinkle - this.memoryTwinkle.value) * ease;
    this.memSizeScale.value += (this.memSizeTarget * this.neuronSizeHere() - this.memSizeScale.value) * ease;
    this.memCap.value = this.uniforms.maxPointSize.value * Math.max(1, this.neuronSizeHere());
    const outside = this.path[this.path.length - 1].kind === 'brain' || this.path[this.path.length - 1].kind === 'core';
    this.memGain.value += ((outside ? crowdGain(this.layout.memories.length) : 1) - this.memGain.value) * ease;
    // Arrived at the core's view: the core slowly fades to a faint glow; leaving brings it back.
    const atCore = this.path[this.path.length - 1].kind === 'core' && !this.tween;
    this.coreFade.value += ((atCore ? 0.15 : 1) - this.coreFade.value) * Math.min(1, dt * (atCore ? 0.9 : 2.5));
    this.coreRingGain.value = this.uniforms.levelGain.value * this.coreFade.value;
    // The prompt ball stays readable in the core's view (it fades less than the rest of the core).
    this.promptGain.value = 0.6 * this.look.brightness * Math.max(0.8, this.coreFade.value);
    this.promptGlow.value = 0.35 + this.coreFlare * 1.2;
    if (now - this.lastHoverCheck > 0.08) { this.lastHoverCheck = now; this.updateHover(); }
    this.updateBeacons(dt);
    this.updateHereMarker(dt, now);
    this.updateCrystals(dt);
    this.bloom.strength += (this.levelLook.bloom * this.look.glow - this.bloom.strength) * ease;
    this.bloom.threshold = this.look.threshold;

    // Waves: the strongest running one drives the shader.
    let waveRadius = 0; let waveStrength = 0;
    for (let i = this.waves.length - 1; i >= 0; i -= 1) {
      const wave = this.waves[i];
      const t = (now - wave.start) / wave.duration;
      if (t > 1) { this.waves.splice(i, 1); continue; }
      if (t < 0) continue;
      const strength = wave.strength * Math.sin(t * Math.PI);
      if (strength > waveStrength) { waveStrength = strength; waveRadius = t * BRAIN_RADIUS * 1.35; }
    }
    // Idle: a slow, faint breath of a wave every few seconds.
    const idle = (now % 7) / 7;
    if (waveStrength < 0.12) { waveStrength = Math.max(waveStrength, 0.12 * Math.sin(idle * Math.PI)); waveRadius = idle * BRAIN_RADIUS * 1.35; }
    this.uniforms.waveRadius.value = waveRadius;
    this.uniforms.waveStrength.value = waveStrength;

    // Activation fades.
    const activation = this.memoryGeometry.getAttribute('activation') as THREE.BufferAttribute;
    let changed = false;
    for (let i = 0; i < this.activation.length; i += 1) {
      const floor = this.warmth[i];
      if (this.activation[i] > floor + 0.001) { this.activation[i] = Math.max(floor, this.activation[i] * Math.exp(-dt * 1.4)); changed = true; } else if (this.activation[i] !== floor) { this.activation[i] = floor; changed = true; }
    }
    if (this.selected) this.activation[this.layout.memoryIndex.get(this.selected.id)!] = Math.max(0.6, this.activation[this.layout.memoryIndex.get(this.selected.id)!]);
    if (changed || this.selected) { (activation.array as Float32Array).set(this.activation); activation.needsUpdate = true; }

    // Core flare: brighter and a little bigger while thoughts gather in it.
    if (this.coreFlare > 0.001 || this.coreFlare !== 0) {
      this.coreFlare = this.coreFlare > 0.001 ? this.coreFlare * Math.exp(-dt * 1.1) : 0;
      const flare = this.coreGeometry.getAttribute('activation') as THREE.BufferAttribute;
      (flare.array as Float32Array).fill(this.coreFlare * 0.6);
      flare.needsUpdate = true;
      this.coreGroup.scale.setScalar(1 + this.coreFlare * 0.12);
    }
    this.coreGroup.rotation.y += dt * (0.25 + this.coreFlare * 0.6);
    if (this.promptBall) this.promptBall.rotation.y -= dt * 0.19;
    for (const child of this.coreGroup.children) if (child.userData.spin) child.rotation.z += dt * child.userData.spin;
    for (const child of this.orbitGroup.children) child.rotation.y += dt * (child.userData.spin ?? 0);

    this.updateSignals(now);
    this.updateAmbient(now);
    this.updateKeeping(now);
    this.updateMoves(now);
    this.updateDynamicLinks(now);
    this.updateLabels(now);
    this.updateNotes(now);
    this.composer.render();
    this.labelRenderer.render(this.scene, this.camera);
  };

  /**
   * Region names (11-23, user): only the three groups furthest to the right of the screen show
   * their names, so turning the sphere brings others in. Only the side facing you counts, and a
   * newcomer must be clearly further right to take a place (no flicker between near-equals).
   */
  private updateLabels(now: number) {
    const last = this.path[this.path.length - 1];
    const galaxyId = this.path[1]?.id;
    const outside = last.kind === 'brain' || last.kind === 'core';
    const eligibleGalaxies = outside ? [...this.galaxyLabels.keys()] : [];
    const inTopic = last.kind === 'sub' ? this.path[2].id : last.kind === 'cluster' && this.hasSubs(last.id) ? last.id : null;
    // In a big topic the names are its small balls'; otherwise the topics of the category.
    const eligibleClusters = outside || inTopic ? [] : [...this.clusterLabels.keys()].filter((id) => {
      const cluster = this.layout.clusters.get(id)!;
      return cluster.galaxyId === galaxyId && (last.kind === 'galaxy' || id !== last.id);
    });
    const eligibleSubs = inTopic ? this.layout.clusters.get(inTopic)!.subIds.filter((id) => id !== last.id) : [];
    const eligible = [...eligibleGalaxies, ...eligibleClusters, ...eligibleSubs];
    const levelKey = this.path.map((level) => level.id).join('/');
    if (levelKey !== this.labelRound.level || now >= this.labelRound.until) {
      const projected = new THREE.Vector3();
      const toCamera = new THREE.Vector3();
      const scored: Array<{ id: string; x: number }> = [];
      for (const id of eligible) {
        const label = this.galaxyLabels.get(id) ?? this.clusterLabels.get(id) ?? this.subLabels.get(id);
        if (!label) continue;
        // The side facing you: in front of the camera, and (on the whole brain) not behind the sphere.
        projected.copy(label.position).project(this.camera);
        if (projected.z > 1 || Math.abs(projected.y) > 0.95) continue;
        if (last.kind === 'brain' && toCamera.copy(this.camera.position).normalize().dot(label.position.clone().normalize()) < -0.1) continue;
        if (last.kind === 'brain' && this.hollowHide(label.position) > 0.3) continue;
        scored.push({ id, x: projected.x });
      }
      scored.sort((a, b) => b.x - a.x);
      const keep = levelKey === this.labelRound.level ? scored.filter((item) => this.labelRound.shown.has(item.id)) : [];
      let shown = scored.slice(0, LABELS_PER_ROUND);
      // Stay with the current names unless someone is clearly further right.
      if (keep.length === LABELS_PER_ROUND || (keep.length && keep.length >= Math.min(LABELS_PER_ROUND, scored.length))) {
        const weakest = Math.min(...keep.map((item) => item.x));
        const challengers = scored.filter((item) => !this.labelRound.shown.has(item.id) && item.x > weakest + 0.06);
        shown = [...keep, ...challengers].sort((a, b) => b.x - a.x).slice(0, LABELS_PER_ROUND);
      }
      this.labelRound = { level: levelKey, shown: new Set(shown.map((item) => item.id)), until: now + 0.2 };
    }
    const eligibleSet = new Set(eligible);
    for (const [id, label] of [...this.galaxyLabels, ...this.clusterLabels, ...this.subLabels]) {
      label.visible = eligibleSet.has(id);
      const showing = this.labelRound.shown.has(id);
      label.element.style.opacity = showing ? '1' : '0';
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('keydown', this.onKey);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.controls.dispose();
    this.container.removeEventListener('wheel', this.onWheel);
    // The renderer stays for the next brain. This brain's buffers and materials are freed a little
    // later, so a brain opened right after (workspace and preview) reuses the compiled shaders.
    const owned = new Set<{ dispose: () => void }>();
    this.scene.traverse((object) => {
      const item = object as THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
      if (item.geometry) owned.add(item.geometry);
      for (const material of Array.isArray(item.material) ? item.material : item.material ? [item.material] : []) {
        owned.add(material);
        for (const value of Object.values(material as unknown as Record<string, unknown>)) if (value instanceof THREE.Texture) owned.add(value);
        for (const uniform of Object.values((material as THREE.ShaderMaterial).uniforms ?? {})) if (uniform?.value instanceof THREE.Texture) owned.add(uniform.value);
      }
    });
    this.renderer.renderLists.dispose();
    giveBackRenderKit(this.kit);
    window.setTimeout(() => { for (const item of owned) item.dispose(); }, 4000);
    this.container.innerHTML = '';
  }
}
