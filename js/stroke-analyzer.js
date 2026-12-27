/**
 * 击球识别与动作数据。输入整段视频的姿态序列，输出击球列表。
 *
 * 用"肩线转动"而不是"手腕速度"判断挥拍：背对镜头时手腕常被身体挡住，坐标会乱跳，
 * 肩线则稳定得多。右手持拍的正手：先向右侧身，再快速转回；反手方向相反。
 */
(function () {
    const deg = 180 / Math.PI;
    const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

    function angle3(a, b, c) {
        const u = [a.x - b.x, a.y - b.y, a.z - b.z], v = [c.x - b.x, c.y - b.y, c.z - b.z];
        const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        return Math.acos(Math.max(-1, Math.min(1, d / (Math.hypot(...u) * Math.hypot(...v) + 1e-9)))) * deg;
    }

    /** 单帧数据，用于仪表盘 */
    function frameMetrics(e) {
        const w = e.world, p = e.points;
        const mid = (i, j) => ({ x: (p[i].x + p[j].x) / 2, y: (p[i].y + p[j].y) / 2 });
        const sh = mid(11, 12), hip = mid(23, 24);
        const torso = Math.hypot(sh.x - hip.x, sh.y - hip.y);
        const angles = {
            right_elbow: angle3(w[12], w[14], w[16]), left_elbow: angle3(w[11], w[13], w[15]),
            right_knee: angle3(w[24], w[26], w[28]), left_knee: angle3(w[23], w[25], w[27]),
        };
        return {
            angles, hip, torso,
            yaw: Math.atan2(w[12].z - w[11].z, w[12].x - w[11].x) * deg,
            kneeBend: 180 - Math.min(angles.right_knee, angles.left_knee),   // 取弯得更深的一侧，跨步时才不会误判
            lean: Math.atan2(Math.abs(sh.x - hip.x), hip.y - sh.y) * deg,
            stance: Math.hypot(p[27].x - p[28].x, p[27].y - p[28].y) / (torso || 1),
        };
    }

    /** 补空帧 + 中值滤波(5) + 三点平滑 */
    function clean(raw) {
        const a = raw.slice();
        let prev = -1;
        for (let i = 0; i < a.length; i++) {
            if (a[i] == null) continue;
            for (let j = prev + 1; j < i; j++) a[j] = prev < 0 ? a[i] : a[prev] + (a[i] - a[prev]) * (j - prev) / (i - prev);
            prev = i;
        }
        for (let j = prev + 1; j < a.length; j++) a[j] = prev < 0 ? 0 : a[prev];
        const m = a.map((_, i) => median(a.slice(Math.max(0, i - 2), i + 3)));
        return m.map((v, i) => 0.25 * (m[i - 1] ?? v) + 0.5 * v + 0.25 * (m[i + 1] ?? v));
    }

    /**
     * frames: [{t, points, world, m} | {t, miss:true}]，等间隔
     * hand: 'right' | 'left'
     */
    function detect(frames, fps, hand) {
        const ok = frames.filter((f) => f.m);
        if (ok.length < fps) return [];
        const sign = hand === 'left' ? -1 : 1;

        // 以全程的主要朝向为 0 度
        let cx = 0, cy = 0;
        ok.forEach((f) => { cx += Math.cos(f.m.yaw / deg); cy += Math.sin(f.m.yaw / deg); });
        const wrap = (v) => ((v + 540) % 360 + 360) % 360 - 180;
        let ref = Math.atan2(cy, cx) * deg;
        ref += median(ok.map((f) => wrap(f.m.yaw - ref)));
        let last = 0;
        const yaw = clean(frames.map((f) => {
            if (!f.m) return null;
            last += wrap(f.m.yaw - ref - last);
            return last;
        })).map((v) => v * sign);

        const N = yaw.length, S = (sec) => Math.max(1, Math.round(sec * fps));
        const found = [];
        const steepest = (a, b, dir) => {
            let best = a, bv = -1;
            for (let i = a; i < b; i++) { const v = dir * (yaw[i + 1] - yaw[i]); if (v > bv) { bv = v; best = i; } }
            return best;
        };
        for (let i = 1; i < N - 1; i++) {
            // 正手：侧身谷底，随后 0.9 秒内转回
            const lo = Math.min(...yaw.slice(Math.max(0, i - S(0.6)), Math.min(N, i + S(0.6))));
            if (yaw[i] === lo && yaw[i] < -25) {
                const end = Math.min(N - 1, i + S(0.9));
                const rise = Math.max(...yaw.slice(i, end + 1)) - yaw[i];
                // 紧跟在反手快速转体后面的谷底是随挥，不是正手引拍
                const before = Math.max(...yaw.slice(Math.max(0, i - S(0.6)), i + 1));
                if (rise > 30 && before < 32) found.push({ i: steepest(i, end, 1), type: 'forehand', turn: -yaw[i] });
            }
            // 反手：反向侧身峰顶，随后 0.7 秒内快速转过正面
            const hi = Math.max(...yaw.slice(Math.max(0, i - S(0.5)), Math.min(N, i + S(0.5))));
            if (yaw[i] === hi && yaw[i] > 35) {
                const end = Math.min(N - 1, i + S(0.95));
                if (Math.min(...yaw.slice(i, end + 1)) < -20) found.push({ i: steepest(i, end, -1), type: 'backhand', turn: yaw[i] });
            }
        }
        // 过顶球：持拍手明显高过头顶
        const W = hand === 'left' ? 15 : 16;
        const up = clean(frames.map((f) => (f.m ? (f.points[0].y - f.points[W].y) / (f.m.torso || 1) : null)));
        for (let i = 1; i < N - 1; i++) {
            const win = up.slice(Math.max(0, i - S(0.4)), Math.min(N, i + S(0.4)));
            if (up[i] > 0.45 && up[i] === Math.max(...win)) found.push({ i, type: 'overhead', turn: Math.max(0, -Math.min(...yaw.slice(Math.max(0, i - S(0.8)), i + 1))) });
        }
        // 0.9 秒内只算一拍，过顶球优先
        found.sort((a, b) => a.i - b.i);
        const out = [];
        for (const f of found) {
            const prev = out[out.length - 1];
            if (prev && f.i - prev.i < S(0.9)) { if (f.type === 'overhead' && prev.type !== 'overhead') out[out.length - 1] = f; continue; }
            out.push(f);
        }
        return out.map((s, k) => {
            const near = frames.slice(Math.max(0, s.i - S(0.15)), s.i + S(0.15) + 1).filter((f) => f.m);
            const med = (key) => median(near.map((f) => f.m[key]));
            return { n: k + 1, t: frames[s.i].t, type: s.type, turn: Math.round(s.turn), knee: Math.round(med('kneeBend')), lean: Math.round(med('lean')), stance: +med('stance').toFixed(2) };
        });
    }

    /** 经验规则提示，不是诊断 */
    function advise(strokes) {
        if (!strokes.length) return ['没有识别到完整的挥拍。请确认框住的是目标球员，并且持拍手选择正确。'];
        const tips = [], times = (a) => a.map((s) => `第 ${s.n} 拍`).join('、');
        const knee = strokes.filter((s) => s.knee < 20);
        if (knee.length >= Math.max(2, strokes.length * 0.3)) tips.push(`${times(knee)}击球时膝盖接近伸直，先降低重心再挥拍。`);
        const turn = strokes.filter((s) => s.type !== 'overhead' && s.turn < 35);
        if (turn.length >= Math.max(2, strokes.length * 0.3)) tips.push(`${times(turn)}侧身幅度偏小，早一点转肩引拍。`);
        const lean = strokes.filter((s) => s.lean > 25);
        if (lean.length) tips.push(`${times(lean)}击球时上身倾斜超过 25°，回看是否够球或没有站稳。`);
        if (!tips.length) tips.push('转体、屈膝和身体倾斜这三项没有触发提示。击球点和随挥请逐拍回看。');
        return tips;
    }

    window.StrokeAnalyzer = { frameMetrics, detect, advise };
})();
