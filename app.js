/* ============================================================
   StockPulse — Trading Indicator Engine
   ============================================================ */

(() => {
    'use strict';

    // ─── Config ─────────────────────────────────────────────
    const CORS_PROXY = 'https://corsproxy.io/?';
    const YAHOO_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart/';
    const DEFAULT_TICKER = 'AAPL';
    const CHART_BG = '#0a0e17';
    const GRID_COLOR = 'rgba(255,255,255,0.03)';
    const COLORS = {
        up: '#22c55e',
        down: '#ef4444',
        sma: '#f5a623',
        ema: '#7b61ff',
        bbUpper: '#00d2ff',
        bbLower: '#00d2ff',
        bbMiddle: 'rgba(0,210,255,0.5)',
        rsi: '#ff6b6b',
        macdLine: '#4ecdc4',
        macdSignal: '#ff6b6b',
        macdHist: '#6366f1',
        volume: 'rgba(99,102,241,0.25)',
        ichTenkan: '#e74c3c',
        ichKijun: '#3498db',
        ichSenkouA: 'rgba(46,204,113,0.6)',
        ichSenkouB: 'rgba(231,76,60,0.6)',
        ichChikou: '#f39c12',
        ichCloudGreen: 'rgba(46,204,113,0.08)',
        ichCloudRed: 'rgba(231,76,60,0.08)',
    };

    // ─── State ──────────────────────────────────────────────
    let state = {
        ticker: DEFAULT_TICKER,
        range: '1mo',
        interval: '1d',
        ohlcv: [],
        indicators: { sma: false, ema: false, bb: false, rsi: false, macd: false, ichimoku: false },
    };

    // ─── Charts ─────────────────────────────────────────────
    let mainChart, candleSeries, volumeSeries;
    let rsiChart, rsiSeries;
    let macdChart, macdLineSeries, macdSignalSeries, macdHistSeries;
    let smaSeries, emaSeries, bbUpperSeries, bbLowerSeries, bbMiddleSeries;
    let ichTenkanSeries, ichKijunSeries, ichSenkouASeries, ichSenkouBSeries, ichChikouSeries;
    let deferredInstallPrompt = null;

    // ─── DOM Refs ───────────────────────────────────────────
    const $id = (id) => document.getElementById(id);
    const $qs = (sel, ctx = document) => ctx.querySelector(sel);
    const $qsa = (sel, ctx = document) => ctx.querySelectorAll(sel);

    // ─── Utils ──────────────────────────────────────────────
    const fmt = (n, d = 2) => n == null ? '—' : Number(n).toFixed(d);
    const fmtVol = (n) => {
        if (n == null) return '—';
        if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
        if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
        if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
        return n.toString();
    };

    function showToast(msg, type = 'info', duration = 3000) {
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        el.textContent = msg;
        $id('toast-container').appendChild(el);
        setTimeout(() => { el.classList.add('fadeout'); }, duration - 300);
        setTimeout(() => el.remove(), duration);
    }

    function showLoading(v) {
        $id('chart-loading').classList.toggle('visible', v);
    }

    function isIos() {
        return /iphone|ipad|ipod/i.test(navigator.userAgent);
    }

    function isInStandaloneMode() {
        return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    }

    function setInstallButtonState({ visible, label = 'Install' }) {
        const btn = $id('install-btn');
        btn.hidden = !visible;
        btn.querySelector('.install-btn-text').textContent = label;
    }

    function openInstallSheet(copy, steps) {
        $id('install-sheet-copy').textContent = copy;
        $id('install-sheet-steps').innerHTML = steps.map((step) => `<li>${step}</li>`).join('');
        $id('install-sheet').hidden = false;
    }

    function closeInstallSheet() {
        $id('install-sheet').hidden = true;
    }

    async function handleInstallClick() {
        if (isInStandaloneMode()) {
            showToast('StockPulse is already installed', 'success');
            return;
        }

        if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            const choice = await deferredInstallPrompt.userChoice;
            if (choice.outcome === 'accepted') {
                showToast('Install started', 'success');
            }
            deferredInstallPrompt = null;
            setInstallButtonState({ visible: false });
            return;
        }

        if (isIos()) {
            openInstallSheet(
                'Safari on iPhone does not show a direct install prompt. Add StockPulse from the Share menu to create a home screen shortcut.',
                [
                    'Open this site in Safari.',
                    'Tap the Share button in the browser toolbar.',
                    'Choose "Add to Home Screen".',
                    'Tap "Add" to save the shortcut.'
                ]
            );
            return;
        }

        openInstallSheet(
            'If your browser did not show the native install prompt yet, you can still add StockPulse manually from the browser menu.',
            [
                'Open the browser menu.',
                'Tap "Install app" or "Add to Home screen".',
                'Confirm the install when prompted.'
            ]
        );
    }

    function setupInstallExperience() {
        const installBtn = $id('install-btn');
        const closeBtn = $id('install-sheet-close');
        const backdrop = $id('install-sheet-backdrop');

        installBtn.addEventListener('click', handleInstallClick);
        closeBtn.addEventListener('click', closeInstallSheet);
        backdrop.addEventListener('click', closeInstallSheet);

        if (isInStandaloneMode()) {
            setInstallButtonState({ visible: false });
            return;
        }

        if (isIos()) {
            setInstallButtonState({ visible: true, label: 'Add' });
        }

        window.addEventListener('beforeinstallprompt', (event) => {
            event.preventDefault();
            deferredInstallPrompt = event;
            setInstallButtonState({ visible: true });
        });

        window.addEventListener('appinstalled', () => {
            deferredInstallPrompt = null;
            setInstallButtonState({ visible: false });
            showToast('StockPulse installed', 'success');
        });
    }

    async function registerServiceWorker() {
        if (!('serviceWorker' in navigator)) return;

        try {
            await navigator.serviceWorker.register('./sw.js');
        } catch (err) {
            console.warn('Service worker registration failed:', err.message);
        }
    }

    // ─── Interval from Range ────────────────────────────────
    function intervalForRange(range) {
        const map = {
            '1d': '5m', '5d': '15m', '1mo': '1d',
            '3mo': '1d', '6mo': '1d', '1y': '1wk', '5y': '1mo',
        };
        return map[range] || '1d';
    }

    // ─── Fetch Data ─────────────────────────────────────────
    async function fetchStockData(ticker, range) {
        const interval = intervalForRange(range);
        state.interval = interval;
        const url = `${YAHOO_BASE}${ticker}?range=${range}&interval=${interval}&includePrePost=false`;

        try {
            const res = await fetch(CORS_PROXY + encodeURIComponent(url));
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            const result = json.chart?.result?.[0];
            if (!result) throw new Error('No data');

            const ts = result.timestamp;
            const q = result.indicators.quote[0];
            const ohlcv = [];
            for (let i = 0; i < ts.length; i++) {
                if (q.open[i] == null) continue;
                ohlcv.push({
                    time: ts[i],
                    open: q.open[i],
                    high: q.high[i],
                    low: q.low[i],
                    close: q.close[i],
                    volume: q.volume[i],
                });
            }
            return ohlcv;
        } catch (err) {
            console.warn('Yahoo fetch failed, using demo data:', err.message);
            showToast('Using demo data — API unavailable', 'info');
            return generateDemoData(range);
        }
    }

    // ─── Demo Data Generator ────────────────────────────────
    function generateDemoData(range) {
        const counts = { '1d': 78, '5d': 60, '1mo': 22, '3mo': 65, '6mo': 130, '1y': 52, '5y': 60 };
        const n = counts[range] || 60;
        const data = [];
        let price = 170 + Math.random() * 30;
        const now = Math.floor(Date.now() / 1000);
        const step = range === '1d' ? 300 : range === '5d' ? 900 : range === '1y' ? 604800 : range === '5y' ? 2592000 : 86400;

        for (let i = n; i >= 0; i--) {
            const t = now - i * step;
            const change = (Math.random() - 0.48) * 4;
            const open = price;
            price = Math.max(50, price + change);
            const close = price;
            const high = Math.max(open, close) + Math.random() * 2;
            const low = Math.min(open, close) - Math.random() * 2;
            const volume = Math.floor(20e6 + Math.random() * 60e6);
            data.push({ time: t, open, high, low, close, volume });
        }
        return data;
    }

    // ─── Technical Indicators ───────────────────────────────
    function computeSMA(data, period = 20) {
        const result = [];
        for (let i = 0; i < data.length; i++) {
            if (i < period - 1) continue;
            let sum = 0;
            for (let j = i - period + 1; j <= i; j++) sum += data[j].close;
            result.push({ time: data[i].time, value: sum / period });
        }
        return result;
    }

    function computeEMA(data, period = 20) {
        const result = [];
        const k = 2 / (period + 1);
        let ema = data.slice(0, period).reduce((s, d) => s + d.close, 0) / period;
        result.push({ time: data[period - 1].time, value: ema });
        for (let i = period; i < data.length; i++) {
            ema = data[i].close * k + ema * (1 - k);
            result.push({ time: data[i].time, value: ema });
        }
        return result;
    }

    function computeRSI(data, period = 14) {
        const result = [];
        let gains = 0, losses = 0;
        for (let i = 1; i <= period; i++) {
            const diff = data[i].close - data[i - 1].close;
            if (diff > 0) gains += diff; else losses -= diff;
        }
        let avgGain = gains / period;
        let avgLoss = losses / period;
        let rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
        result.push({ time: data[period].time, value: rsi });

        for (let i = period + 1; i < data.length; i++) {
            const diff = data[i].close - data[i - 1].close;
            avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
            avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
            rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
            result.push({ time: data[i].time, value: rsi });
        }
        return result;
    }

    function computeMACD(data, fast = 12, slow = 26, signal = 9) {
        const emaF = computeEMA(data, fast);
        const emaS = computeEMA(data, slow);

        // Align by time
        const sMap = new Map(emaS.map(d => [d.time, d.value]));
        const macdLine = [];
        for (const d of emaF) {
            if (sMap.has(d.time)) {
                macdLine.push({ time: d.time, value: d.value - sMap.get(d.time) });
            }
        }

        // Signal line (EMA of MACD)
        const k = 2 / (signal + 1);
        if (macdLine.length < signal) return { macdLine, signalLine: [], histogram: [] };
        let sigEma = macdLine.slice(0, signal).reduce((s, d) => s + d.value, 0) / signal;
        const signalLine = [{ time: macdLine[signal - 1].time, value: sigEma }];
        for (let i = signal; i < macdLine.length; i++) {
            sigEma = macdLine[i].value * k + sigEma * (1 - k);
            signalLine.push({ time: macdLine[i].time, value: sigEma });
        }

        // Histogram
        const sigMap = new Map(signalLine.map(d => [d.time, d.value]));
        const histogram = macdLine.filter(d => sigMap.has(d.time)).map(d => ({
            time: d.time,
            value: d.value - sigMap.get(d.time),
            color: d.value - sigMap.get(d.time) >= 0 ? COLORS.up : COLORS.down,
        }));

        return { macdLine, signalLine, histogram };
    }

    function computeBollingerBands(data, period = 20, mult = 2) {
        const upper = [], lower = [], middle = [];
        for (let i = period - 1; i < data.length; i++) {
            let sum = 0;
            for (let j = i - period + 1; j <= i; j++) sum += data[j].close;
            const mean = sum / period;
            let sqSum = 0;
            for (let j = i - period + 1; j <= i; j++) sqSum += (data[j].close - mean) ** 2;
            const std = Math.sqrt(sqSum / period);
            middle.push({ time: data[i].time, value: mean });
            upper.push({ time: data[i].time, value: mean + mult * std });
            lower.push({ time: data[i].time, value: mean - mult * std });
        }
        return { upper, lower, middle };
    }

    // ─── Ichimoku Cloud ─────────────────────────────────────
    function computeIchimoku(data, tenkanP = 9, kijunP = 26, senkouBP = 52) {
        const highLow = (start, end) => {
            let hi = -Infinity, lo = Infinity;
            for (let i = start; i <= end; i++) {
                if (data[i]) {
                    hi = Math.max(hi, data[i].high);
                    lo = Math.min(lo, data[i].low);
                }
            }
            return (hi + lo) / 2;
        };

        const tenkan = [], kijun = [], senkouA = [], senkouB = [], chikou = [];

        for (let i = 0; i < data.length; i++) {
            // Tenkan-sen
            if (i >= tenkanP - 1) {
                tenkan.push({ time: data[i].time, value: highLow(i - tenkanP + 1, i) });
            }
            // Kijun-sen
            if (i >= kijunP - 1) {
                kijun.push({ time: data[i].time, value: highLow(i - kijunP + 1, i) });
            }
            // Chikou Span (close plotted 26 periods back)
            if (i >= kijunP) {
                chikou.push({ time: data[i - kijunP].time, value: data[i].close });
            }
        }

        // Senkou Span A & B — projected 26 periods ahead
        // We use future timestamps by estimating step size
        const step = data.length >= 2 ? data[data.length - 1].time - data[data.length - 2].time : 86400;
        for (let i = 0; i < data.length; i++) {
            const futureTime = data[i].time + kijunP * step;
            if (i >= kijunP - 1 && tenkan.length > 0 && kijun.length > 0) {
                const tIdx = i - (tenkanP - 1);
                const kIdx = i - (kijunP - 1);
                if (tIdx < tenkan.length && kIdx < kijun.length) {
                    const tVal = tenkan[tIdx].value;
                    const kVal = kijun[kIdx].value;
                    senkouA.push({ time: futureTime, value: (tVal + kVal) / 2 });
                }
            }
            if (i >= senkouBP - 1) {
                senkouB.push({ time: futureTime, value: highLow(i - senkouBP + 1, i) });
            }
        }

        return { tenkan, kijun, senkouA, senkouB, chikou };
    }

    // ─── W/V/M Pattern Detection on Chikou Span ─────────────
    function detectChikouPatterns(chikou, windowSize = 5, tolerance = 0.015) {
        if (chikou.length < windowSize * 3) return [];

        // Find local extrema
        const extrema = [];
        for (let i = 2; i < chikou.length - 2; i++) {
            const prev2 = chikou[i - 2].value, prev1 = chikou[i - 1].value;
            const curr = chikou[i].value;
            const next1 = chikou[i + 1].value, next2 = chikou[i + 2].value;

            if (curr <= prev1 && curr <= next1 && curr <= prev2 && curr <= next2) {
                extrema.push({ idx: i, type: 'trough', value: curr, time: chikou[i].time });
            } else if (curr >= prev1 && curr >= next1 && curr >= prev2 && curr >= next2) {
                extrema.push({ idx: i, type: 'peak', value: curr, time: chikou[i].time });
            }
        }

        const patterns = [];
        const priceRange = Math.max(...chikou.map(c => c.value)) - Math.min(...chikou.map(c => c.value));
        const tol = priceRange * tolerance;

        for (let i = 0; i < extrema.length; i++) {
            // V Pattern: single sharp trough (buy signal)
            if (extrema[i].type === 'trough') {
                const hasPeakBefore = i > 0 && extrema[i - 1].type === 'peak';
                const hasPeakAfter = i < extrema.length - 1 && extrema[i + 1].type === 'peak';
                if (hasPeakBefore && hasPeakAfter) {
                    const dropBefore = extrema[i - 1].value - extrema[i].value;
                    const riseAfter = extrema[i + 1].value - extrema[i].value;
                    if (dropBefore > tol * 2 && riseAfter > tol * 2) {
                        patterns.push({
                            type: 'V',
                            direction: 'bullish',
                            time: extrema[i].time,
                            idx: extrema[i].idx,
                            price: extrema[i].value,
                            label: 'V-Bottom (Buy Signal)',
                        });
                    }
                }
            }

            // W Pattern: double bottom (stronger buy signal)
            if (i >= 3 && extrema[i].type === 'trough') {
                // Look for pattern: trough - peak - trough (with similar low levels)
                for (let j = i - 2; j >= Math.max(0, i - 4); j--) {
                    if (extrema[j].type === 'trough') {
                        const diff = Math.abs(extrema[j].value - extrema[i].value);
                        if (diff < tol) {
                            // Check there's a peak between
                            let hasMidPeak = false;
                            for (let k = j + 1; k < i; k++) {
                                if (extrema[k].type === 'peak' && extrema[k].value > extrema[i].value + tol) {
                                    hasMidPeak = true;
                                    break;
                                }
                            }
                            if (hasMidPeak) {
                                patterns.push({
                                    type: 'W',
                                    direction: 'bullish',
                                    time: extrema[i].time,
                                    idx: extrema[i].idx,
                                    price: extrema[i].value,
                                    label: 'W-Bottom (Strong Buy)',
                                });
                                break;
                            }
                        }
                    }
                }
            }

            // M Pattern: double top (sell signal)
            if (i >= 3 && extrema[i].type === 'peak') {
                for (let j = i - 2; j >= Math.max(0, i - 4); j--) {
                    if (extrema[j].type === 'peak') {
                        const diff = Math.abs(extrema[j].value - extrema[i].value);
                        if (diff < tol) {
                            let hasMidTrough = false;
                            for (let k = j + 1; k < i; k++) {
                                if (extrema[k].type === 'trough' && extrema[k].value < extrema[i].value - tol) {
                                    hasMidTrough = true;
                                    break;
                                }
                            }
                            if (hasMidTrough) {
                                patterns.push({
                                    type: 'M',
                                    direction: 'bearish',
                                    time: extrema[i].time,
                                    idx: extrema[i].idx,
                                    price: extrema[i].value,
                                    label: 'M-Top (Strong Sell)',
                                });
                                break;
                            }
                        }
                    }
                }
            }
        }

        // Deduplicate patterns close together
        const deduped = [];
        for (const p of patterns) {
            const dup = deduped.find(d => d.type === p.type && Math.abs(d.idx - p.idx) < 3);
            if (!dup) deduped.push(p);
        }
        return deduped;
    }

    // ─── Chart Initialization ───────────────────────────────
    function createChartOptions(container) {
        return {
            width: container.clientWidth,
            height: container.clientHeight,
            layout: {
                background: { color: CHART_BG },
                textColor: '#9ca3af',
                fontFamily: "'Inter', sans-serif",
                fontSize: 11,
            },
            grid: {
                vertLines: { color: GRID_COLOR },
                horzLines: { color: GRID_COLOR },
            },
            crosshair: {
                mode: LightweightCharts.CrosshairMode.Normal,
                vertLine: { color: 'rgba(99,102,241,0.3)', width: 1, style: 2 },
                horzLine: { color: 'rgba(99,102,241,0.3)', width: 1, style: 2 },
            },
            rightPriceScale: {
                borderColor: 'rgba(255,255,255,0.06)',
                scaleMargins: { top: 0.1, bottom: 0.1 },
            },
            timeScale: {
                borderColor: 'rgba(255,255,255,0.06)',
                timeVisible: true,
                secondsVisible: false,
            },
            handleScroll: { vertTouchDrag: false },
        };
    }

    function initMainChart() {
        const container = $id('main-chart');
        if (mainChart) { mainChart.remove(); }
        mainChart = LightweightCharts.createChart(container, createChartOptions(container));

        candleSeries = mainChart.addCandlestickSeries({
            upColor: COLORS.up,
            downColor: COLORS.down,
            borderUpColor: COLORS.up,
            borderDownColor: COLORS.down,
            wickUpColor: COLORS.up,
            wickDownColor: COLORS.down,
        });

        volumeSeries = mainChart.addHistogramSeries({
            priceFormat: { type: 'volume' },
            priceScaleId: 'volume',
            color: COLORS.volume,
        });
        mainChart.priceScale('volume').applyOptions({
            scaleMargins: { top: 0.85, bottom: 0 },
        });

        // Crosshair move for stats
        mainChart.subscribeCrosshairMove(onCrosshairMove);
    }

    function initRSIChart() {
        const container = $id('rsi-chart');
        if (rsiChart) { rsiChart.remove(); }
        rsiChart = LightweightCharts.createChart(container, {
            ...createChartOptions(container),
            rightPriceScale: {
                borderColor: 'rgba(255,255,255,0.06)',
                scaleMargins: { top: 0.1, bottom: 0.1 },
            },
        });
        rsiSeries = rsiChart.addLineSeries({
            color: COLORS.rsi,
            lineWidth: 2,
            priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) },
        });
        // Add 70/30 guide lines
        const overbought = rsiChart.addLineSeries({ color: 'rgba(239,68,68,0.3)', lineWidth: 1, lineStyle: 2 });
        const oversold = rsiChart.addLineSeries({ color: 'rgba(34,197,94,0.3)', lineWidth: 1, lineStyle: 2 });
        // We'll set data after
        rsiChart._guideSeries = { overbought, oversold };
    }

    function initMACDChart() {
        const container = $id('macd-chart');
        if (macdChart) { macdChart.remove(); }
        macdChart = LightweightCharts.createChart(container, createChartOptions(container));
        macdLineSeries = macdChart.addLineSeries({ color: COLORS.macdLine, lineWidth: 2 });
        macdSignalSeries = macdChart.addLineSeries({ color: COLORS.macdSignal, lineWidth: 1 });
        macdHistSeries = macdChart.addHistogramSeries({
            color: COLORS.macdHist,
            priceFormat: { type: 'custom', formatter: (v) => v.toFixed(3) },
        });
    }

    // ─── Render ─────────────────────────────────────────────
    function render() {
        const data = state.ohlcv;
        if (!data.length) return;

        // Candles + Volume
        candleSeries.setData(data.map(d => ({ time: d.time, open: d.open, high: d.high, low: d.low, close: d.close })));
        volumeSeries.setData(data.map(d => ({
            time: d.time,
            value: d.volume,
            color: d.close >= d.open ? 'rgba(34,197,94,0.25)' : 'rgba(239,68,68,0.25)',
        })));

        // Overlays
        renderOverlays();

        // Ichimoku
        renderIchimoku();

        // Oscillators
        renderRSI();
        renderMACD();

        // Stats
        updateStats(data[data.length - 1]);
        updateStockInfo(data);

        mainChart.timeScale().fitContent();
    }

    function renderOverlays() {
        const data = state.ohlcv;

        // SMA
        if (smaSeries) { mainChart.removeSeries(smaSeries); smaSeries = null; }
        if (state.indicators.sma) {
            smaSeries = mainChart.addLineSeries({ color: COLORS.sma, lineWidth: 2 });
            smaSeries.setData(computeSMA(data, 20));
        }

        // EMA
        if (emaSeries) { mainChart.removeSeries(emaSeries); emaSeries = null; }
        if (state.indicators.ema) {
            emaSeries = mainChart.addLineSeries({ color: COLORS.ema, lineWidth: 2 });
            emaSeries.setData(computeEMA(data, 20));
        }

        // Bollinger Bands
        if (bbUpperSeries) { mainChart.removeSeries(bbUpperSeries); bbUpperSeries = null; }
        if (bbLowerSeries) { mainChart.removeSeries(bbLowerSeries); bbLowerSeries = null; }
        if (bbMiddleSeries) { mainChart.removeSeries(bbMiddleSeries); bbMiddleSeries = null; }
        if (state.indicators.bb) {
            const bb = computeBollingerBands(data, 20, 2);
            bbUpperSeries = mainChart.addLineSeries({ color: COLORS.bbUpper, lineWidth: 1, lineStyle: 2 });
            bbLowerSeries = mainChart.addLineSeries({ color: COLORS.bbLower, lineWidth: 1, lineStyle: 2 });
            bbMiddleSeries = mainChart.addLineSeries({ color: COLORS.bbMiddle, lineWidth: 1 });
            bbUpperSeries.setData(bb.upper);
            bbLowerSeries.setData(bb.lower);
            bbMiddleSeries.setData(bb.middle);
        }
    }

    function renderIchimoku() {
        // Remove old series
        if (ichTenkanSeries) { try { mainChart.removeSeries(ichTenkanSeries); } catch(e){} ichTenkanSeries = null; }
        if (ichKijunSeries) { try { mainChart.removeSeries(ichKijunSeries); } catch(e){} ichKijunSeries = null; }
        if (ichSenkouASeries) { try { mainChart.removeSeries(ichSenkouASeries); } catch(e){} ichSenkouASeries = null; }
        if (ichSenkouBSeries) { try { mainChart.removeSeries(ichSenkouBSeries); } catch(e){} ichSenkouBSeries = null; }
        if (ichChikouSeries) { try { mainChart.removeSeries(ichChikouSeries); } catch(e){} ichChikouSeries = null; }

        const legendEl = $id('ichimoku-legend');
        const signalsBar = $id('pattern-signals-bar');

        if (!state.indicators.ichimoku) {
            legendEl.style.display = 'none';
            signalsBar.style.display = 'none';
            return;
        }

        legendEl.style.display = 'flex';
        const data = state.ohlcv;
        const ich = computeIchimoku(data);

        // Tenkan-sen
        ichTenkanSeries = mainChart.addLineSeries({ color: COLORS.ichTenkan, lineWidth: 1.5 });
        ichTenkanSeries.setData(ich.tenkan);

        // Kijun-sen
        ichKijunSeries = mainChart.addLineSeries({ color: COLORS.ichKijun, lineWidth: 1.5 });
        ichKijunSeries.setData(ich.kijun);

        // Senkou Span A (cloud top/bottom)
        ichSenkouASeries = mainChart.addLineSeries({ color: COLORS.ichSenkouA, lineWidth: 1 });
        ichSenkouASeries.setData(ich.senkouA);

        // Senkou Span B (cloud top/bottom)
        ichSenkouBSeries = mainChart.addLineSeries({ color: COLORS.ichSenkouB, lineWidth: 1 });
        ichSenkouBSeries.setData(ich.senkouB);

        // Chikou Span
        ichChikouSeries = mainChart.addLineSeries({ color: COLORS.ichChikou, lineWidth: 2, lineStyle: 0 });
        ichChikouSeries.setData(ich.chikou);

        // Detect W/V/M patterns on Chikou Span
        const patterns = detectChikouPatterns(ich.chikou);

        // Add markers to the chikou series
        if (patterns.length > 0) {
            const markers = patterns.map(p => ({
                time: p.time,
                position: p.direction === 'bullish' ? 'belowBar' : 'aboveBar',
                color: p.direction === 'bullish' ? COLORS.up : COLORS.down,
                shape: p.direction === 'bullish' ? 'arrowUp' : 'arrowDown',
                text: p.type + (p.direction === 'bullish' ? ' ▲' : ' ▼'),
            }));
            markers.sort((a, b) => a.time - b.time);
            ichChikouSeries.setMarkers(markers);
        }

        // Update signals bar
        renderPatternSignals(patterns);
    }

    function renderPatternSignals(patterns) {
        const bar = $id('pattern-signals-bar');
        const list = $id('signals-list');
        list.innerHTML = '';

        if (!patterns.length) {
            bar.style.display = 'none';
            return;
        }

        bar.style.display = 'flex';
        patterns.forEach(p => {
            const badge = document.createElement('div');
            badge.className = `signal-badge ${p.direction}`;
            const icon = p.direction === 'bullish' ? '▲' : '▼';
            badge.innerHTML = `<span class="signal-type">${icon}</span><span class="signal-label">${p.type}-Pattern: ${p.label}</span><span style="opacity:0.6;">@ $${fmt(p.price)}</span>`;
            list.appendChild(badge);
        });
    }

    function renderRSI() {
        const wrapper = $id('rsi-chart-wrapper');
        if (!state.indicators.rsi) {
            wrapper.style.display = 'none';
            return;
        }
        wrapper.style.display = 'block';
        if (!rsiChart) initRSIChart();
        const rsiData = computeRSI(state.ohlcv, 14);
        rsiSeries.setData(rsiData);

        // Guide lines
        if (rsiData.length >= 2) {
            const guideTimes = [rsiData[0].time, rsiData[rsiData.length - 1].time];
            rsiChart._guideSeries.overbought.setData(guideTimes.map(t => ({ time: t, value: 70 })));
            rsiChart._guideSeries.oversold.setData(guideTimes.map(t => ({ time: t, value: 30 })));
        }
        rsiChart.timeScale().fitContent();
    }

    function renderMACD() {
        const wrapper = $id('macd-chart-wrapper');
        if (!state.indicators.macd) {
            wrapper.style.display = 'none';
            return;
        }
        wrapper.style.display = 'block';
        if (!macdChart) initMACDChart();
        const { macdLine, signalLine, histogram } = computeMACD(state.ohlcv);
        macdLineSeries.setData(macdLine);
        macdSignalSeries.setData(signalLine);
        macdHistSeries.setData(histogram);
        macdChart.timeScale().fitContent();
    }

    // ─── Stats Update ───────────────────────────────────────
    function updateStats(bar) {
        if (!bar) return;
        $id('stat-open').textContent = fmt(bar.open);
        $id('stat-high').textContent = fmt(bar.high);
        $id('stat-low').textContent = fmt(bar.low);
        $id('stat-close').textContent = fmt(bar.close);
        $id('stat-volume').textContent = fmtVol(bar.volume);
        const avgV = state.ohlcv.reduce((s, d) => s + d.volume, 0) / state.ohlcv.length;
        $id('stat-avgvol').textContent = fmtVol(avgV);
    }

    function updateStockInfo(data) {
        const last = data[data.length - 1];
        const first = data[0];
        $id('stock-name').textContent = state.ticker.toUpperCase();
        $id('stock-price').textContent = '$' + fmt(last.close);
        const change = last.close - first.open;
        const pct = (change / first.open) * 100;
        const el = $id('stock-change');
        el.textContent = `${change >= 0 ? '+' : ''}${fmt(change)} (${pct >= 0 ? '+' : ''}${fmt(pct)}%)`;
        el.className = 'stock-change ' + (change >= 0 ? 'up' : 'down');
    }

    function onCrosshairMove(param) {
        if (!param.time) return;
        const bar = param.seriesData?.get(candleSeries);
        if (bar) updateStats(bar);
    }

    // ─── Sync Time Scales ───────────────────────────────────
    function syncTimeScales() {
        const charts = [mainChart, rsiChart, macdChart].filter(Boolean);
        if (charts.length <= 1) return;
        charts.forEach((c, idx) => {
            c.timeScale().subscribeVisibleLogicalRangeChange((range) => {
                if (!range) return;
                charts.forEach((other, j) => {
                    if (j !== idx) other.timeScale().setVisibleLogicalRange(range);
                });
            });
        });
    }

    // ─── Load Ticker ────────────────────────────────────────
    async function loadTicker(ticker, range) {
        state.ticker = ticker.toUpperCase();
        state.range = range;
        showLoading(true);
        const data = await fetchStockData(state.ticker, range);
        state.ohlcv = data;

        initMainChart();
        if (state.indicators.rsi) { initRSIChart(); }
        if (state.indicators.macd) { initMACDChart(); }

        render();
        syncTimeScales();
        showLoading(false);
        showToast(`Loaded ${state.ticker}`, 'success', 2000);
    }

    // ─── Resize Handler ────────────────────────────────────
    function handleResize() {
        requestAnimationFrame(() => {
            const mc = $id('main-chart');
            if (mainChart) mainChart.resize(mc.clientWidth, mc.clientHeight);
            const rc = $id('rsi-chart');
            if (rsiChart && state.indicators.rsi) rsiChart.resize(rc.clientWidth, rc.clientHeight);
            const mx = $id('macd-chart');
            if (macdChart && state.indicators.macd) macdChart.resize(mx.clientWidth, mx.clientHeight);
        });
    }

    // ─── Event Listeners ────────────────────────────────────
    function bindEvents() {
        // Search
        const input = $id('ticker-input');
        const searchBtn = $id('search-btn');
        const doSearch = () => {
            const t = input.value.trim();
            if (t) loadTicker(t, state.range);
        };
        searchBtn.addEventListener('click', doSearch);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });

        // Timeframe buttons
        $qsa('.tf-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                $qsa('.tf-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                loadTicker(state.ticker, btn.dataset.range);
            });
        });

        // Indicator toggles
        $qsa('[data-indicator]').forEach((cb) => {
            cb.addEventListener('change', () => {
                state.indicators[cb.dataset.indicator] = cb.checked;
                if (cb.dataset.indicator === 'rsi' || cb.dataset.indicator === 'macd') {
                    // Need re-init for sub-charts
                    if (cb.dataset.indicator === 'rsi') {
                        if (cb.checked) { initRSIChart(); }
                        renderRSI();
                    }
                    if (cb.dataset.indicator === 'macd') {
                        if (cb.checked) { initMACDChart(); }
                        renderMACD();
                    }
                    syncTimeScales();
                    // Resize after DOM changes
                    requestAnimationFrame(handleResize);
                } else if (cb.dataset.indicator === 'ichimoku') {
                    renderIchimoku();
                } else {
                    renderOverlays();
                }
            });
        });

        // Resize
        window.addEventListener('resize', () => {
            requestAnimationFrame(handleResize);
        });
    }

    // ─── Init ───────────────────────────────────────────────
    async function init() {
        setupInstallExperience();
        registerServiceWorker();
        bindEvents();
        await loadTicker(DEFAULT_TICKER, state.range);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
