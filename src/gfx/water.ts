import * as THREE from 'three';
import { shared } from './atmosphere';
import type { Terrain } from './terrain';
import { lakeMaps, waveTexture, type LakeMaps } from './water-maps';
import { FRAG, VERT } from './water-shader';

/** So weit reicht die Wasserfläche zur Kamera hin: Auch im Tiefflug darf ihre vordere Kante nie ins Bild kommen */
const FRONT = 280;
/** Das Spiegelbild ist halb so fein wie das Bild und reicht oben um diesen Anteil weiter: Steile Wellenflanken spiegeln, was über dem Bildrand liegt */
const SCALE = 0.5, MARGIN = 0.22;

/** Material, Uniforms und Spiegelbild überleben den Wechsel der Mission; je Zeitpunkt gibt es nur einen See */
const U = {
  uShore: { value: null as THREE.Texture | null }, uHorz: { value: null as THREE.Texture | null },
  uRect: { value: new THREE.Vector4() }, uHRect: { value: new THREE.Vector4() },
  uRefl: { value: null as THREE.Texture | null }, uReflZ: { value: null as THREE.Texture | null }, uReflM: { value: new THREE.Matrix4() },
  uReflP: { value: new THREE.Vector4() }, uReflS: { value: new THREE.Vector3() },
};
const mats: (THREE.ShaderMaterial | null)[] = [null, null, null];
let refl: THREE.WebGLRenderTarget | null = null;

/**
 * See einer Mission: Wasserfläche, Ufer und Bergkulisse aus dem Gelände, bei hoher Grafikstufe die gespiegelte Szene.
 * Die Fläche liegt überall genau auf dem Wasserspiegel der Simulation.
 */
export class Lake {
  readonly mesh: THREE.Mesh;
  private maps: LakeMaps;
  private u = U;
  private rcam = new THREE.PerspectiveCamera();
  private pv = new THREE.Matrix4(); private clean = new THREE.Matrix4(); private plane = new THREE.Plane(); private up = new THREE.Vector3(0, 1, 0); private clip = new THREE.Vector4(); private size = new THREE.Vector2(); private bg = new THREE.Color();
  /** Was hinter allem liegt (Himmel); von selbst erkannt, wenn nicht gesetzt */
  backdrop: THREE.Object3D[] | null = null;
  /** Vor und nach dem Spiegelbild: Kleinkram ausblenden, den man im Wasser nicht vermisst */
  onMirror: ((on: boolean) => void) | null = null;

  constructor(private terrain: Terrain, readonly level: number) {
    const m = (this.maps = lakeMaps(terrain, level, FRONT)), { x0, x1 } = terrain;
    U.uReflP.value.x = 0; this.u.uShore.value = m.shore; this.u.uHorz.value = m.horizon; this.u.uRect.value.copy(m.rect); this.u.uHRect.value.copy(m.hrect);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0, 0, m.z0, x1, 0, m.z0, x0, 0, FRONT, x1, 0, FRONT], 3));
    g.setIndex([0, 2, 1, 1, 2, 3]);
    this.mesh = new THREE.Mesh(g, this.material(2));
    this.mesh.position.y = level; this.mesh.visible = m.any;
    // Vor Rauch, Regen und Gischt zeichnen: die liegen über dem Wasser
    this.mesh.renderOrder = -5;
  }
  private material(q: number) {
    return (mats[q] ??= new THREE.ShaderMaterial({
      defines: { Q: q }, vertexShader: VERT, fragmentShader: FRAG, lights: true, fog: true, transparent: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...shared, ...this.u, uWave: { value: waveTexture(q > 0) } },
    }));
  }

  /**
   * Welcher Teil des Bildes Wasser zeigt: [links, rechts, oben] in Bildkoordinaten von -1 bis 1, oder null.
   * Grob und vorsichtig aus dem Wasserraster; verdeckt gilt eine Stelle nur, wenn das Gelände den Blick klar versperrt.
   */
  private bounds(c: THREE.PerspectiveCamera): [number, number, number] | null {
    const { cells, nx, nz, cx, cz, x0, z0 } = this.maps, L = this.level, p = c.position, t = this.terrain;
    const e = this.pv.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements;
    let left = 1, right = -1, top = -2;
    // Ragt das Gelände bei zs deutlich über den Sehstrahl zum Wasserpunkt (x, zf)?
    const over = (x: number, zf: number, zs: number) => { const k = (p.z - zs) / (p.z - zf); return t.at(p.x + (x - p.x) * k, zs) > p.y + (L - p.y) * k + 2.5; };
    const row = (zf: number, zn: number, j: number) => {
      if (zf > p.z - 3) return;
      zn = Math.min(zn, p.z - 3);
      const wf = e[7] * L + e[11] * zf + e[15], wn = e[7] * L + e[11] * zn + e[15];
      if (wf <= 0 || wn <= 0) return;
      for (let i = 0; i < nx; i++) {
        if (!cells[j * nx + i]) continue;
        const xa = x0 + i * cx, xb = xa + cx, xm = xa + cx / 2;
        // Bildkoordinaten der vier Ecken (w hängt auch von x ab, falls die Kamera je schwenkt)
        const ax = (e[0] * xa + e[4] * L + e[8] * zf + e[12]) / (wf + e[3] * xa), bx = (e[0] * xb + e[4] * L + e[8] * zf + e[12]) / (wf + e[3] * xb);
        const cxn = (e[0] * xa + e[4] * L + e[8] * zn + e[12]) / (wn + e[3] * xa), dx = (e[0] * xb + e[4] * L + e[8] * zn + e[12]) / (wn + e[3] * xb);
        const lo = Math.min(ax, cxn), hi = Math.max(bx, dx);
        if (hi < -1 || lo > 1) continue;
        const yf = (e[1] * xm + e[5] * L + e[9] * zf + e[13]) / (wf + e[3] * xm), yn = (e[1] * xm + e[5] * L + e[9] * zn + e[13]) / (wn + e[3] * xm);
        if (yf < -1 || yn > 1) continue;
        // Nur prüfen, was den Ausschnitt noch vergrößern würde
        if (lo >= left && hi <= right && yf <= top) continue;
        // Verdeckt? Der Rücken der Spielebene und die Hänge dahinter können den See verbergen.
        if (zf < -4 && (over(xm, zf, 0) || over(xm, zf, -4 + (zf + 4) * 0.45) || over(xm, zf, -4 + (zf + 4) * 0.8))) continue;
        left = Math.min(left, Math.max(-1, lo)); right = Math.max(right, Math.min(1, hi)); top = Math.max(top, Math.min(1, yf));
      }
    };
    for (let j = 0; j < nz; j++) row(z0 + j * cz, z0 + (j + 1) * cz, j);
    // Davor, zur Kamera hin, steht überall Wasser, wo es an der vorderen Geländekante steht
    row(this.maps.z1, FRONT, nz - 1);
    return top > -2 ? [left, right, top] : null;
  }

  /**
   * Vor dem eigentlichen Bild: die Szene von unterhalb der Wasserfläche gesehen. Nur bei hoher Grafikstufe und nur,
   * wenn Wasser im Bild ist; gezeichnet wird bloß der Ausschnitt, den das Wasser spiegeln kann.
   * hide: was sich nicht spiegeln soll (Partikel, Regen).
   * hold: das Spiegelbild des letzten Bildes noch einmal verwenden; seine Abbildung steht in uReflM und passt weiter dazu.
   */
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, c: THREE.PerspectiveCamera, hide: THREE.Object3D[], quality: number, force = false, hold = false) {
    const q = Math.min(2, Math.max(0, Math.round(quality))), P = this.u.uReflP.value;
    if (hold && P.x > 0 && q > 1) return;
    this.mesh.material = this.material(q);
    P.x = 0;
    if (q < 2 || !this.mesh.visible || c.position.y < this.level + 0.5) return;
    // force: beim Vorwärmen auch spiegeln, wenn gerade kein Wasser im Bild ist
    const b = this.bounds(c) ?? (force ? ([-1, 1, 1] as [number, number, number]) : null);
    if (!b) return;
    const v = this.rcam, L = this.level, d = r.getDrawingBufferSize(this.size);
    const W = Math.max(2, Math.min(1280, Math.round(d.x * SCALE))), H = Math.max(2, Math.round((W * d.y) / d.x)), M = Math.round(H * MARGIN);
    if (!refl) {
      // Mit Verkleinerungsstufen: Raues Wasser liest das Spiegelbild unscharf. Die Tiefe sagt, wie weit das Gespiegelte entfernt ist.
      const t = (refl = new THREE.WebGLRenderTarget(W, H + M, { colorSpace: THREE.SRGBColorSpace, depthTexture: new THREE.DepthTexture(W, H + M), generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }));
      // Als „XR-Ziel“ gekennzeichnet zeichnet three.js hinein wie in das Bild selbst, also mit denselben Shadern statt mit einem zweiten
      // Satz ohne Tonmapping; der Wasser-Shader rechnet die Farben zurück. RGBA8 fest, sonst kodierte die Grafikkarte ein zweites Mal.
      (t as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true; t.texture.internalFormat = 'RGBA8';
      t.scissorTest = true;
    }
    const t = refl;
    if (t.width !== W || t.height !== H + M) t.setSize(W, H + M);
    this.u.uRefl.value = t.texture; this.u.uReflZ.value = t.depthTexture;

    // Gespiegelte Kamera. Ihr Bild liegt im unteren Teil des Ziels, darüber der Rand für steilere Blickwinkel.
    v.fov = c.fov; v.aspect = c.aspect; v.near = c.near; v.far = c.far;
    v.position.set(c.position.x, 2 * L - c.position.y, c.position.z); v.rotation.set(-c.rotation.x, 0, 0); v.updateMatrixWorld();
    const sy = H / (H + M), th = 2 * Math.tan((c.fov * Math.PI) / 360);
    this.u.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5 * sy, 0, 0.5 * sy, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(v.matrixWorldInverse);
    this.u.uReflS.value.set(1 / (th * c.aspect), sy / th, H + M);
    // Ausschnitt: Wasser unten im Bild spiegelt, was im Spiegelbild oben liegt
    const px0 = Math.max(0, Math.floor((b[0] * 0.5 + 0.44) * W)), px1 = Math.min(W, Math.ceil((b[1] * 0.5 + 0.56) * W)), py0 = Math.max(0, Math.floor((0.46 - b[2] * 0.5) * H));
    v.setViewOffset(W, H, px0, -M, px1 - px0, H + M - py0); v.updateProjectionMatrix();
    t.viewport.set(px0, py0, px1 - px0, H + M - py0); t.scissor.copy(t.viewport);

    const sky = this.backdrop ?? scene.children.filter((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; return o.renderOrder < 0 && !!m && m.depthTest === false; });
    const all = [this.mesh, ...hide], was = all.map((o) => o.visible), skyWas = sky.map((o) => o.visible);
    const auto = r.shadowMap.autoUpdate, clear = r.autoClear, target = r.getRenderTarget(), alpha = r.getClearAlpha();
    all.forEach((o) => { o.visible = false; }); this.onMirror?.(true);
    r.getClearColor(this.bg); r.setClearColor(shared.uHor.value, 1);
    r.shadowMap.autoUpdate = false; r.autoClear = false;
    r.setRenderTarget(t); r.clear();
    sky.forEach((o) => { o.visible = false; });
    const clean = this.clean.copy(v.projectionMatrix);
    // Alles unter dem Wasserspiegel abschneiden, indem die vordere Grenzfläche der Abbildung auf die Wasserfläche gelegt wird
    // (schiefe Projektion nach Lengyel). So brauchen die Materialien keine eigene Schnittebene.
    const pl = this.plane.set(this.up, -(L - 0.12)).applyMatrix4(v.matrixWorldInverse), k = this.clip.set(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
    const pe = v.projectionMatrix.elements, qx = (Math.sign(k.x) + pe[8]) / pe[0], qy = (Math.sign(k.y) + pe[9]) / pe[5], qw = (1 + pe[10]) / pe[14];
    const dq = k.x * qx + k.y * qy - k.z + k.w * qw;
    // Tiefenwert mal Abstand der Wasserstelle mal P.y = Anteil des Spiegelwegs, der hinter der Wasserfläche liegt
    P.y = dq / -k.w;
    k.multiplyScalar(2 / dq);
    pe[2] = k.x; pe[6] = k.y; pe[10] = k.z + 1; pe[14] = k.w;
    v.projectionMatrixInverse.copy(v.projectionMatrix).invert();
    t.texture.generateMipmaps = false;
    r.render(scene, v);
    // Himmel zuletzt, wo noch nichts steht, und mit unverzerrter Abbildung: Er rechnet seine Blickrichtung aus der Projektion zurück
    v.projectionMatrix.copy(clean); v.projectionMatrixInverse.copy(clean).invert();
    t.texture.generateMipmaps = true;
    sky.forEach((o, i) => { o.visible = skyWas[i]; if (o.visible) r.render(o, v); });
    r.setRenderTarget(target); r.setClearColor(this.bg, alpha);
    r.shadowMap.autoUpdate = auto; r.autoClear = clear;
    all.forEach((o, i) => { o.visible = was[i]; }); this.onMirror?.(false);
    P.x = 1;
  }
  dispose() {
    this.maps.shore.dispose(); this.maps.horizon.dispose(); this.mesh.geometry.dispose();
  }
}
