// Optional on-device person segmentation (MediaPipe selfie segmenter).
// Loaded lazily only when the "Person" cutout mode is chosen.

const VER = '0.10.21';
const BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VER}`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export class PersonSegmenter {
  constructor() {
    this.state = 'idle'; // idle | loading | ready | error
    this.seg = null;
    this.lastTs = 0;
    this.error = null;
  }

  load() {
    if (this.promise) return this.promise;
    this.state = 'loading';
    this.promise = (async () => {
      const vision = await import(/* webpackIgnore: true */ `${BASE}/vision_bundle.mjs`);
      const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      try {
        this.seg = await vision.ImageSegmenter.createFromOptions(fileset, opts('GPU'));
      } catch {
        this.seg = await vision.ImageSegmenter.createFromOptions(fileset, opts('CPU'));
      }
      this.state = 'ready';
      return this.seg;
    })().catch((e) => {
      this.state = 'error';
      this.error = e;
      this.promise = null;
      throw e;
    });
    return this.promise;
  }

  /**
   * Segment one frame. Returns {bytes:Uint8Array, w, h} or null.
   * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|ImageBitmap} image
   */
  run(image) {
    if (this.state !== 'ready') return null;
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    let out = null;
    try {
      this.seg.segmentForVideo(image, ts, (res) => {
        const m = res.confidenceMasks && res.confidenceMasks[0];
        if (!m) return;
        const f = m.getAsFloat32Array();
        const bytes = new Uint8Array(f.length);
        for (let i = 0; i < f.length; i++) bytes[i] = f[i] * 255;
        out = { bytes, w: m.width, h: m.height };
      });
    } catch (e) {
      console.warn('segment failed', e);
    }
    return out;
  }
}
