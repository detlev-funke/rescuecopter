import * as THREE from 'three';

/**
 * Grafikstufe des laufenden Bildes. Sie steckt überall in Uniforms und Mengen, nie in Shader-Varianten: Ein Wechsel im Flug
 * übersetzt deshalb nichts neu. px ist die Bildhöhe in echten Pixeln bei vollem Maßstab; Detailstufen richten sich danach und
 * nicht nach der gerade gezeichneten Auflösung, sonst würde jede Regelung der Auflösung Netze umbauen.
 */
export const tier = { q: 2, px: 1080 };

/** Obergrenzen je Stufe: Pixeldichte und Bildpunkte in Millionen. Große Schirme rechnen sonst ein Vielfaches vom Handy. */
const DPR = [1, 1.75, 2], MPIX = [0.6, 1.3, 2.2];
export function pixelRatio(w: number, h: number, q: number) {
  return Math.min(devicePixelRatio, DPR[q], Math.sqrt((MPIX[q] * 1e6) / Math.max(1, w * h)));
}
/** Texturen, deren gerichtete Filterung mit der Stufe wächst: Sie kostet je Zugriff ein Mehrfaches */
const aniso: { t: THREE.Texture; a: number[] }[] = [];
export function anisotropic(t: THREE.Texture, a: number[]) { aniso.push({ t, a }); t.anisotropy = a[tier.q]; return t; }
export function setTier(q: number) {
  tier.q = q;
  for (const { t, a } of aniso) if (t.anisotropy !== a[q]) { t.anisotropy = a[q]; t.needsUpdate = true; }
}
