(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const FPS = 20;
    const LINKS = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];
    const LABEL = {
        tennis: { forehand: '正手', backhand: '反手', overhead: '发球/高压' },
        badminton: { forehand: '正手', backhand: '反手', overhead: '过顶球' },
    };
    const video = $('video'), overlay = $('overlay'), g = overlay.getContext('2d');
    const engine = new PoseEngine();
    let sport = 'tennis', mode = 'pick', box = null, drag = null;
    let frames = [], strokes = [], url = null, stopFlag = false, run = 0;

    const status = (text, cls = '') => { $('status-text').textContent = text; $('status-dot').className = 'status-dot ' + cls; };
    const sec = (t) => t.toFixed(1) + ' 秒';

    function setMode(m) {
        mode = m;
        $('step-pick').hidden = m !== 'pick';
        $('step-work').hidden = m === 'pick';
        $('setup').hidden = m !== 'setup';
        $('running').hidden = m !== 'running';
        $('review').hidden = m !== 'review';
        $('side').hidden = m !== 'review';
        $('stage').classList.toggle('picking', m === 'setup');
        layout();
    }

    /** 让叠加层与视频实际画面对齐（视频可能有黑边） */
    function layout() {
        if (!video.videoWidth) return;
        const bw = video.clientWidth, bh = video.clientHeight;
        const k = Math.min(bw / video.videoWidth, bh / video.videoHeight);
        const w = video.videoWidth * k, h = video.videoHeight * k;
        Object.assign(overlay.style, { left: (bw - w) / 2 + 'px', top: (bh - h) / 2 + 'px', width: w + 'px', height: h + 'px' });
        const r = window.devicePixelRatio || 1;
        overlay.width = Math.round(w * r); overlay.height = Math.round(h * r);
        draw();
    }

    function seekTo(t) {
        return new Promise((res) => {
            t = Math.min(Math.max(0, t), Math.max(0, video.duration - 0.01));
            if (Math.abs(video.currentTime - t) < 1e-4 && video.readyState >= 2) return res();
            const done = () => { clearTimeout(timer); video.removeEventListener('seeked', done); res(); };
            const timer = setTimeout(done, 4000);
            video.addEventListener('seeked', done);
            video.currentTime = t;
        });
    }

    // ---------- 选视频 ----------
    $('file').addEventListener('change', (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (!f) return;
        $('pick-error').textContent = '';
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(f);
        video.src = url;
        video.load();
        status('读取视频', 'processing');
    });
    video.addEventListener('error', () => {
        if (!video.getAttribute('src')) return;
        setMode('pick'); status('就绪');
        $('pick-error').textContent = '这个浏览器打不开该视频。iPhone 的 HEVC 视频请先转成 H.264 的 MP4，或在 Safari 中打开。';
    });
    video.addEventListener('loadeddata', () => {
        if (mode !== 'pick' || !video.getAttribute('src')) return;
        if (!video.videoWidth) { $('pick-error').textContent = '没有读到画面，请换一个视频文件。'; return; }
        toSetup();
    });

    function toSetup() {
        run++;
        box = null; frames = []; strokes = [];
        $('start').disabled = true;
        $('setup-text').textContent = '拖动鼠标或手指，框住要分析的球员';
        $('scrub').max = $('seek').max = video.duration;
        $('scrub').value = video.currentTime;
        $('scrub-out').textContent = sec(video.currentTime);
        $('progress').style.width = '0';
        video.pause();
        setMode('setup'); status('等待框选');
    }
    $('scrub').addEventListener('input', () => {
        video.currentTime = +$('scrub').value; $('scrub-out').textContent = sec(+$('scrub').value);
        box = null; $('start').disabled = true; draw();
    });
    video.addEventListener('seeked', () => { if (mode !== 'running') draw(); });

    // ---------- 框选 ----------
    const pt = (e) => {
        const r = overlay.getBoundingClientRect(), c = (v, m) => Math.max(0, Math.min(m, v));
        return { x: c((e.clientX - r.left) / r.width, 1) * video.videoWidth, y: c((e.clientY - r.top) / r.height, 1) * video.videoHeight };
    };
    overlay.addEventListener('pointerdown', (e) => { if (mode !== 'setup') return; drag = pt(e); overlay.setPointerCapture(e.pointerId); });
    overlay.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const p = pt(e);
        box = { x: Math.min(p.x, drag.x), y: Math.min(p.y, drag.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) };
        draw();
    });
    overlay.addEventListener('pointercancel', () => { drag = null; });
    overlay.addEventListener('pointerup', () => {
        if (!drag) return;
        drag = null;
        const good = box && box.h > video.videoHeight * 0.04 && box.w > 8;
        if (!good) box = null;
        $('start').disabled = !good;
        $('setup-text').textContent = good ? '框好了。不准可以重新拖一次' : '框太小了，请从头到脚框住球员';
        draw();
    });

    // ---------- 分析 ----------
    $('start').addEventListener('click', async () => {
        const id = ++run, from = video.currentTime, sel = box;
        stopFlag = false; frames = [];
        setMode('running');
        $('run-text').textContent = '正在加载识别模型，首次约需下载 20 MB';
        status('加载模型', 'processing');
        try {
            await engine.init(1);
            if (id !== run) return;
            engine.start(video, sel);
            const total = Math.floor((video.duration - from) * FPS), t0 = performance.now();
            for (let i = 0; i < total && !stopFlag; i++) {
                const t = from + i / FPS;
                await seekTo(t);
                const e = await engine.estimate(video);
                if (id !== run) return;
                if (e) e.m = StrokeAnalyzer.frameMetrics(e);
                frames.push(e ? { t, ...e } : { t });
                if (i === FPS && frames.every((f) => !f.m)) { fail('这个框里没有识别到人。请换一个球员更清楚的时刻，从头到脚重新框一次。'); return; }
                const p = (i + 1) / total, left = (performance.now() - t0) / (i + 1) * (total - i - 1) / 1000;
                $('progress').style.width = p * 100 + '%';
                if (i % 5 === 0) $('run-text').textContent = `正在分析 ${Math.round(p * 100)}%` + (i > 20 ? `，约剩 ${Math.ceil(left)} 秒` : '');
                status('分析中', 'processing');
                draw(frames[frames.length - 1]);
            }
            finish(from);
        } catch (err) {
            console.error(err);
            if (id === run) fail('识别模型没有启动。请用最新版 Chrome、Edge 或 Safari，并通过网址打开，不要直接双击文件。');
        }
    });
    function fail(msg) { toSetup(); $('setup-text').textContent = msg; }
    $('stop').addEventListener('click', () => { stopFlag = true; });

    async function finish(from) {
        strokes = StrokeAnalyzer.detect(frames, FPS, $('hand').value);
        setMode('review'); status('分析完成', 'active');
        renderStrokes(); heat();
        await seekTo(strokes.length ? strokes[0].t : from);
        tick();
    }

    // ---------- 回看 ----------
    const frameAt = (t) => frames.length ? frames[Math.max(0, Math.min(frames.length - 1, Math.round((t - frames[0].t) * FPS)))] : null;

    function draw(f) {
        const W = overlay.width, H = overlay.height, k = W / (video.videoWidth || 1);
        g.clearRect(0, 0, W, H);
        if (mode === 'setup' && box) {
            g.strokeStyle = '#00f0ff'; g.lineWidth = 3; g.strokeRect(box.x * k, box.y * k, box.w * k, box.h * k);
            return;
        }
        if (mode !== 'running' && mode !== 'review') return;
        f = f || frameAt(video.currentTime);
        if (!f || !f.points) return;
        const p = f.points, r = Math.max(2, f.m.torso * k * 0.055);
        g.lineCap = 'round'; g.lineWidth = r * 1.1;
        for (const [a, b] of LINKS) {
            g.globalAlpha = Math.min(p[a].v, p[b].v) > 0.4 ? 0.95 : 0.3;   // 半透明 = 被遮挡，位置是推测的
            g.strokeStyle = a % 2 && b % 2 ? '#33ff88' : a % 2 || b % 2 ? '#e8e8f0' : '#ffaa33';
            g.beginPath(); g.moveTo(p[a].x * k, p[a].y * k); g.lineTo(p[b].x * k, p[b].y * k); g.stroke();
        }
        g.globalAlpha = 1;
        const s = strokes.find((s) => Math.abs(s.t - f.t) < 0.35);
        if (mode === 'review' && s) {
            const size = Math.max(14, H * 0.035);
            g.font = `700 ${size}px sans-serif`; g.textAlign = 'center'; g.lineWidth = size / 5; g.strokeStyle = '#000'; g.fillStyle = '#fff';
            const txt = `${s.n} ${LABEL[sport][s.type]}`, y = Math.max(size * 1.2, p[0].y * k - f.m.torso * k * 0.9);
            g.strokeText(txt, p[0].x * k, y); g.fillText(txt, p[0].x * k, y);
        }
    }

    function renderStrokes() {
        strokes.forEach((s, i) => { s.n = i + 1; });
        $('count').textContent = `共 ${strokes.length} 拍`;
        $('strokes').replaceChildren(...strokes.map((s) => {
            const li = document.createElement('li'); li.dataset.t = s.t;
            const jump = document.createElement('button'); jump.className = 'jump'; jump.textContent = `第 ${s.n} 拍 · ${sec(s.t)}`;
            jump.onclick = () => { video.pause(); video.currentTime = s.t; };
            const sel = document.createElement('select'); sel.setAttribute('aria-label', `第 ${s.n} 拍类型`);
            for (const [k, v] of Object.entries(LABEL[sport])) sel.add(new Option(v, k, false, k === s.type));
            sel.onchange = () => { s.type = sel.value; renderStrokes(); draw(); };
            const del = document.createElement('button'); del.className = 'ghost del'; del.textContent = '删除';
            del.onclick = () => { strokes = strokes.filter((x) => x !== s); renderStrokes(); draw(); };
            const info = document.createElement('small'); info.textContent = `侧身 ${s.turn}°，屈膝 ${s.knee}°，上身倾斜 ${s.lean}°`;
            li.append(jump, sel, del, info);
            return li;
        }));
        $('tips').replaceChildren(...StrokeAnalyzer.advise(strokes).map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
        tick();
    }

    function tick() {
        const t = video.currentTime;
        if (mode !== 'review') return;
        $('seek').value = t; $('seek-out').textContent = sec(t);
        const f = frameAt(t);
        const a = f && f.m ? f.m.angles : null;
        for (const [id, key] of [['v-re', 'right_elbow'], ['v-le', 'left_elbow'], ['v-rk', 'right_knee'], ['v-lk', 'left_knee']]) $(id).textContent = a ? Math.round(a[key]) + '°' : '–';
        document.querySelectorAll('#strokes li').forEach((li) => li.classList.toggle('on', Math.abs(+li.dataset.t - t) < 0.35));
        draw();
    }
    (function loop() { if (mode === 'review' && !video.paused) tick(); requestAnimationFrame(loop); })();
    video.addEventListener('seeked', tick);
    video.addEventListener('play', () => { $('play').textContent = '暂停'; });
    video.addEventListener('pause', () => { $('play').textContent = '播放'; });
    $('play').addEventListener('click', () => (video.paused ? video.play() : video.pause()));
    $('seek').addEventListener('input', () => { video.pause(); video.currentTime = +$('seek').value; });
    $('rate').addEventListener('change', () => { video.playbackRate = +$('rate').value; });

    function heat() {
        const c = $('heat'), h = c.getContext('2d');
        c.height = Math.round(c.width * video.videoHeight / video.videoWidth);
        const k = c.width / video.videoWidth;
        h.clearRect(0, 0, c.width, c.height);
        try { h.globalAlpha = 0.45; h.drawImage(video, 0, 0, c.width, c.height); } catch (e) { /* 仅作底图 */ }
        h.globalAlpha = 0.07; h.fillStyle = '#ffaa33';
        for (const f of frames) if (f.m) { h.beginPath(); h.arc((f.points[27].x + f.points[28].x) / 2 * k, (f.points[27].y + f.points[28].y) / 2 * k, 11, 0, 7); h.fill(); }
        h.globalAlpha = 1;
    }

    $('csv').addEventListener('click', () => {
        const rows = [['拍', '时间(秒)', '类型', '侧身角度', '屈膝角度', '上身倾斜', '站距/躯干长'], ...strokes.map((s) => [s.n, s.t.toFixed(2), LABEL[sport][s.type], s.turn, s.knee, s.lean, s.stance])];
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' }));
        a.download = '击球数据.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $('again').addEventListener('click', toSetup);
    document.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', () => {
        run++; stopFlag = true; video.pause(); video.removeAttribute('src'); video.load(); setMode('pick'); status('就绪');
    }));
    document.querySelectorAll('[data-sport]').forEach((b) => b.addEventListener('click', () => {
        sport = b.dataset.sport;
        document.querySelectorAll('[data-sport]').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', x === b); });
        if (mode === 'review') { renderStrokes(); draw(); }
    }));
    $('upload-label').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
    window.addEventListener('resize', layout);
})();
