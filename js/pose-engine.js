/**
 * 姿态引擎：在浏览器里运行 MediaPipe Pose，并跟踪用户框选的那名球员。
 * 视频只在本机解码，不上传。
 */
class PoseEngine {
    constructor(vendorPath = 'vendor/mediapipe-pose/') {
        this.vendorPath = vendorPath;
        this.pose = null;
        this.last = null;
        this.canvas = document.createElement('canvas');
        this.canvas.width = this.canvas.height = 512;
        this.ctx = this.canvas.getContext('2d');
    }

    async init(complexity = 1) {
        if (!this.pose) {
            this.pose = new Pose({ locateFile: (f) => this.vendorPath + f });
            this.pose.onResults((r) => { this.last = r; });
        }
        this.pose.setOptions({
            modelComplexity: complexity,
            smoothLandmarks: false,        // 挥拍很快，平滑会抹掉击球瞬间
            minDetectionConfidence: 0.4,
            minTrackingConfidence: 0.4,
        });
        await this.pose.initialize();
        this.pose.reset();
    }

    /** box: {x,y,w,h} 视频像素；为空则分析整幅画面 */
    start(video, box) {
        this.W = video.videoWidth;
        this.H = video.videoHeight;
        this.fixed = !box;
        const side = box ? Math.max(box.w, box.h) * 1.7 : Math.max(this.W, this.H);
        this.roi = box
            ? { cx: box.x + box.w / 2, cy: box.y + box.h / 2, side }
            : { cx: this.W / 2, cy: this.H / 2, side };
        this.minSide = side * 0.6;
        this.maxSide = side * 1.8;
        this.misses = 0;
        this.pose.reset();
    }

    async estimate(video) {
        const { cx, cy, side } = this.roi;
        const n = this.canvas.width;
        const k = n / side;
        const x0 = cx - side / 2;
        const y0 = cy - side / 2;
        this.ctx.fillStyle = '#222';
        this.ctx.fillRect(0, 0, n, n);
        this.ctx.drawImage(video, -x0 * k, -y0 * k, this.W * k, this.H * k);
        this.last = null;
        await this.pose.send({ image: this.canvas });
        const r = this.last;
        if (!r || !r.poseLandmarks) return this._miss();

        const points = r.poseLandmarks.map((p) => ({
            x: x0 + p.x * side, y: y0 + p.y * side, v: p.visibility ?? 0,
        }));
        const core = [11, 12, 23, 24];
        const conf = core.reduce((s, i) => s + points[i].v, 0) / 4;
        if (conf < 0.5) return this._miss();
        this.misses = 0;

        if (!this.fixed) {
            const body = [0, 11, 12, 23, 24, 25, 26, 27, 28].map((i) => points[i]);
            const xs = body.map((p) => p.x), ys = body.map((p) => p.y);
            const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
            const want = Math.min(this.maxSide, Math.max(this.minSide, Math.max(x2 - x1, y2 - y1) * 1.9));
            this.roi = {
                cx: cx + ((x1 + x2) / 2 - cx) * 0.6,
                cy: cy + ((y1 + y2) / 2 - cy) * 0.6,
                side: side + (want - side) * 0.15,
            };
        }
        return { points, world: r.poseWorldLandmarks, conf };
    }

    _miss() {
        this.misses++;
        if (!this.fixed) this.roi.side = Math.min(this.maxSide, this.roi.side * 1.03);
        return null;
    }
}
window.PoseEngine = PoseEngine;
